import type { IdentifiedLease } from "../../connections/offer.js";
import { oneAtATime } from "../../server/one-at-a-time.js";
import { gateIds } from "../activate/decide/gates.js";
import type { SavedSettings } from "../activate/settings/form.js";

import { type ConnectionDrivers, LiveConnections, type UnbuiltConnection } from "./connections.js";
import {
  type Built,
  type ChangeOutcome,
  type GateCloser,
  type PendingInstallation,
  type Preparation,
  type ResourceGates,
  resourceGates,
  type Target,
} from "./gates.js";
import { liveGates, type LiveReads, type LiveSettings, readLive } from "./read.js";

/** What is open, and the connections behind it, of the settings that are live. */
export interface LiveInstallation {
  /** The settings that were live when this was opened. */
  readonly openedWith: SavedSettings;
  /**
   * What a change of the settings or a publication closes its gates with. What it closed is then installed here, once it
   * has committed. Each is known by an ID of `gateIds`.
   */
  readonly gates: GateCloser & Pick<ResourceGates, "prepare" | "isAbsent">;
  /** Hold those of these connections that are there now, by their IDs, whether their gates are open or not. */
  readonly lease: (ids: readonly string[]) => IdentifiedLease;
  /**
   * Prepare work on every dependency of `closure`. It holds the connections among them, by their IDs, until it is
   * released. Undefined when one of them is not ready.
   */
  readonly prepare: (closure: readonly string[]) => (Preparation & IdentifiedLease) | undefined;
  /** Install what is still shut, and try each connection again that could not be built. Rejects if what it needs cannot be read. */
  readonly retry: () => Promise<void>;
  readonly state: () => LiveState;
  /**
   * Start and open nothing more, and close every connection, which waits for the requests that are under way on it.
   * Call it once what holds leases has ended or was told to, and at once when the lock is lost.
   */
  readonly close: () => Promise<void>;
}

export interface LiveState {
  /** Whether something that has committed is shut because what is live could not be read. It is read again soon. */
  readonly isUnread: boolean;
  /** The connections that may be used and could not be built. */
  readonly problems: readonly UnbuiltConnection[];
}

/** How long after a read that failed what is live is read again, for as long as something is shut that needs it. */
const readAgainMs = 30_000;

const connectionPrefix = gateIds.connection("");
const isOfConnection = (gate: string) => gate.startsWith(connectionPrefix);
const connectionIdsIn = (gates: readonly string[]) =>
  gates.filter(isOfConnection).map(gate => gate.slice(connectionPrefix.length));

const nothingBuilt = { release: () => undefined };

class Installation implements LiveInstallation {
  readonly openedWith: SavedSettings;
  readonly #reads: LiveReads;
  readonly #gates: ResourceGates = resourceGates();
  readonly #connections: LiveConnections;
  /** Two that install at once could each take what the other has built for its own. */
  readonly #queue = oneAtATime();
  readonly gates: LiveInstallation["gates"] = {
    close: (generation, affected) => this.#close(generation, affected),
    prepare: (closure, acquire) => this.#prepare(closure, acquire),
    isAbsent: gate => this.#gates.isAbsent(gate) || this.#isUnbuilt(gate),
  };
  /** There while what is live could not be read and is still needed. */
  #readingAgain: NodeJS.Timeout | undefined;
  #isClosed = false;

  constructor(reads: LiveReads, openedWith: SavedSettings, drivers?: ConnectionDrivers) {
    this.openedWith = openedWith;
    this.#reads = reads;
    this.#connections = new LiveConnections(drivers);
  }

  /** Shut all that is live and install it. Nobody has this installation yet, so nothing else is installed meanwhile. */
  async open(live: LiveSettings) {
    // Nobody is told the generation of a gate here.
    this.#gates.close(0, liveGates(live)).committed();
    await this.#install(live);
  }

  #close(generation: number, affected: ReadonlyMap<string, Target>): ChangeOutcome {
    const replacement = this.#gates.close(generation, affected);
    return {
      committed: () => {
        const gates = replacement.committed();
        // Nothing goes back to what was before, so what is left without a target can go.
        connectionIdsIn(gates.filter(gate => affected.get(gate) === "missing")).forEach(id => {
          this.#connections.drop(id);
        });
        this.#connections.forgetProblems(connectionIdsIn(gates));
        if (gates.length > 0) {
          this.#installSoon();
        }
      },
      // An earlier change can be the only one able to open what this one leaves shut.
      rolledBack: () => {
        if (replacement.rolledBack().length > 0) {
          this.#installSoon();
        }
      },
    };
  }

  /** Nobody waits for it, and `state` tells what came of it. */
  #installSoon() {
    this.#queue.run(() => this.#install()).catch(() => undefined);
  }

  #prepare(...given: Parameters<ResourceGates["prepare"]>): Preparation | undefined {
    const preparation = this.#isClosed ? undefined : this.#gates.prepare(...given);
    return (
      preparation && {
        ...preparation,
        start: initiate => (this.#isClosed ? undefined : preparation.start(initiate)),
      }
    );
  }

  /** Only another change or `retry` has one built again that could not be. */
  #isUnbuilt(gate: string) {
    return this.#connections.problems().some(({ connectionId }) => gateIds.connection(connectionId) === gate);
  }

  lease(ids: readonly string[]) {
    return this.#connections.lease(ids);
  }

  prepare(closure: readonly string[]) {
    const lease = this.lease(connectionIdsIn(closure));
    const preparation = this.gates.prepare(closure, () => lease);
    if (!preparation) {
      lease.release();
      return undefined;
    }
    return { ...lease, ...preparation };
  }

  retry() {
    return this.#queue.run(() => {
      this.#connections.forgetProblems(this.#connections.problems().map(({ connectionId }) => connectionId));
      return this.#install();
    });
  }

  state() {
    return { isUnread: this.#readingAgain !== undefined, problems: this.#connections.problems() };
  }

  close() {
    this.#isClosed = true;
    this.#readAgain(false);
    return this.#connections.close();
  }

  /** Open what has committed and is shut, from `given` or else from what is live now. */
  async #install(given?: LiveSettings) {
    // Before the read, since what commits after it is not in it.
    const pending = this.#gates.pending();
    for (const one of pending.filter(({ id }) => !isOfConnection(id))) {
      await this.#open(one, () => nothingBuilt);
    }
    // One that could not be built is not tried again until a change closes it or somebody asks.
    const refused = new Set(this.#connections.problems().map(({ connectionId }) => gateIds.connection(connectionId)));
    const shut = new Map(
      pending.filter(({ id }) => isOfConnection(id) && !refused.has(id)).map(one => [one.id, one] as const),
    );
    if (shut.size === 0) {
      this.#readAgain(false);
      return;
    }
    const { settings, secrets } = given ?? (await this.#read());
    for (const connection of settings.connections) {
      const one = shut.get(gateIds.connection(connection.id));
      if (one) {
        await this.#open(one, () => this.#connections.install(connection, secrets));
      }
    }
  }

  async #read() {
    try {
      const live = await readLive(this.#reads);
      this.#readAgain(false);
      return live;
    } catch (error) {
      this.#readAgain(true);
      throw error;
    }
  }

  #readAgain(isNeeded: boolean) {
    clearTimeout(this.#readingAgain);
    this.#readingAgain = undefined;
    if (isNeeded && !this.#isClosed) {
      this.#readingAgain = setTimeout(() => {
        this.#installSoon();
      }, readAgainMs);
      this.#readingAgain.unref();
    }
  }

  async #open({ install }: PendingInstallation, build: () => Built) {
    if (!this.#isClosed) {
      // The connection is held before its gate opens, so that nobody who finds it open gets the one before.
      await install(async () => Promise.resolve(build()));
    }
  }
}

/**
 * Open what is live: every gate is shut until then, and nothing of it is known from before. So this is also how a
 * process goes on after one that ended between a change and its installation. Give `decide` of the stores that hold the
 * lock. Rejects if what is live cannot be read. A connection that cannot be built stays shut and keeps nothing else so.
 * `installGuarded` is for durable runs.
 */
export async function installLive(reads: LiveReads, drivers?: ConnectionDrivers): Promise<LiveInstallation> {
  const live = await readLive(reads);
  const installation = new Installation(reads, live.settings, drivers);
  await installation.open(live);
  return installation;
}
