import type { IdentifiedLease } from "../../connections/offer.js";
import { oneAtATime } from "../../server/one-at-a-time.js";
import { gateIds } from "../activate/decide/gates.js";

import { LiveConnections, type UnbuiltConnection } from "./connections.js";
import {
  type Built,
  type Preparation,
  type Replacement,
  type ResourceGates,
  resourceGates,
  type Target,
} from "./gates.js";
import { liveGates, type LiveReads, readLive } from "./read.js";

/** What is open, and the connections behind it, of the settings that are live. */
export interface LiveInstallation {
  /**
   * Prepare work on every dependency of `closure`, which are IDs of `gateIds`. It holds the connections among them, by
   * their IDs, until it is released. Undefined when one of them is not ready.
   */
  readonly prepare: (closure: readonly string[]) => (Preparation & IdentifiedLease) | undefined;
  /** Install what is still shut, and try each connection again that could not be built. Rejects if nothing was read. */
  readonly retry: () => Promise<void>;
  readonly state: () => LiveState;
  /**
   * Start and open nothing more, and close every connection, which waits for the requests that are under way on it.
   * Call it once what holds leases has ended or was told to, and at once when the lock is lost.
   */
  readonly close: () => Promise<void>;
}

export interface LiveState {
  /** Whether what is live could not be read when it was last to be installed. What a change closed is then shut. */
  readonly isUnread: boolean;
  /** The connections that may be used and could not be built. */
  readonly problems: readonly UnbuiltConnection[];
}

/** What was closed for one activation. */
interface Change {
  readonly replacement: Replacement;
  /** What it has not opened yet. */
  readonly shut: Set<string>;
  isCommitted: boolean;
}

const connectionPrefix = gateIds.connection("");
/** The connection that a gate is of, or nothing for another gate. */
const connectionIdOf = (gate: string) =>
  gate.startsWith(connectionPrefix) ? gate.slice(connectionPrefix.length) : undefined;
const connectionIdsIn = (gates: Iterable<string>) => [...gates].flatMap(gate => connectionIdOf(gate) ?? []);

const nothingBuilt = { release: () => undefined };

class Installation implements LiveInstallation {
  readonly #reads: LiveReads;
  readonly #gates: ResourceGates = resourceGates();
  readonly #connections = new LiveConnections();
  /** Those of which something is shut, the earlier first. */
  readonly #changes = new Set<Change>();
  /** Two that install at once could each take what the other has built for its own. */
  readonly #queue = oneAtATime();
  #isUnread = false;
  #isClosed = false;

  constructor(reads: LiveReads) {
    this.#reads = reads;
  }

  /** Shut all that is live and have it installed. */
  async open(affected: ReadonlyMap<string, Target>) {
    // Nobody is told the generation of a gate here.
    const replacement = this.#gates.close(0, affected);
    replacement.committed();
    const present = [...affected].filter(([, target]) => target === "present");
    this.#changes.add({ replacement, shut: new Set(present.map(([gate]) => gate)), isCommitted: true });
    await this.#queue.run(() => this.#install());
  }

  prepare(closure: readonly string[]) {
    const lease = this.#connections.lease(connectionIdsIn(closure));
    const preparation = this.#isClosed ? undefined : this.#gates.prepare(closure, () => lease);
    if (!preparation) {
      lease.release();
      return undefined;
    }
    const start: Preparation["start"] = initiate => (this.#isClosed ? undefined : preparation.start(initiate));
    return { ...lease, ...preparation, start };
  }

  retry() {
    return this.#queue.run(() => {
      this.#connections.problems().forEach(({ connectionId }) => {
        this.#connections.forgetProblem(connectionId);
      });
      return this.#install();
    });
  }

  state() {
    return { isUnread: this.#isUnread, problems: this.#connections.problems() };
  }

  close() {
    this.#isClosed = true;
    return this.#connections.close();
  }

  /** Open what the committed changes have shut. Each can only open what no later change has shut since. */
  async #install() {
    // Not what commits while this waits: that is not in what was read before.
    const committed = [...this.#changes].filter(({ isCommitted }) => isCommitted);
    for (const change of committed) {
      for (const gate of change.shut) {
        if (connectionIdOf(gate) === undefined) {
          await this.#open(change, gate, () => nothingBuilt);
        }
      }
    }
    if (committed.some(({ shut }) => connectionIdsIn(shut).length > 0)) {
      await this.#installConnections(committed);
    }
    for (const change of committed.filter(({ shut }) => shut.size === 0)) {
      this.#changes.delete(change);
    }
  }

  async #installConnections(committed: readonly Change[]) {
    const { settings, secrets } = await this.#read();
    for (const change of committed) {
      for (const connection of settings.connections) {
        const gate = gateIds.connection(connection.id);
        if (change.shut.has(gate)) {
          await this.#open(change, gate, () => this.#connections.install(connection, secrets));
        }
      }
    }
  }

  async #read() {
    try {
      const live = await readLive(this.#reads);
      this.#isUnread = false;
      return live;
    } catch (error) {
      this.#isUnread = true;
      throw error;
    }
  }

  async #open({ replacement, shut }: Change, gate: string, build: () => Built) {
    // The connection is held before its gate opens, so that nobody who finds it open gets the one before.
    if (!this.#isClosed && (await replacement.install(gate, async () => Promise.resolve(build())))) {
      shut.delete(gate);
    }
  }
}

/**
 * Open what is live: every gate is shut until then, and nothing of it is known from before. So this is also how a
 * process goes on after one that ended between a change and its installation. Give `decide` of the stores that hold the
 * lock. Rejects if what is live cannot be read. A connection that cannot be built stays shut and keeps nothing else so.
 */
export async function installLive(reads: LiveReads): Promise<LiveInstallation> {
  const installation = new Installation(reads);
  await installation.open(liveGates(await readLive(reads)));
  return installation;
}
