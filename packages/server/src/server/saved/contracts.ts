import { codes, QuasitError, type HostTool } from "@quasit/core";

import { digestOf } from "../../durable/admission/catalog.js";
import { listTools } from "../../durable/discovery/ask.js";
import type { GuardedInstallation } from "../../durable/discovery/sending/drivers.js";
import { within } from "../../durable/discovery/sending/scope.js";
import { gateIds } from "../../saved/activate/decide/gates.js";
import type { SavedConnection } from "../../saved/activate/settings/form.js";
import { usedIdentity } from "../../saved/admit/access.js";
import { interfaceDigest } from "../../saved/check/interface.js";
import type { ToolInterface } from "../../saved/check/job.js";
import type { AskedConnection, ConnectionAnswer, ContractSource } from "../../saved/check/read/contracts.js";
import type { ObjectId } from "../../saved/identity/ids.js";
import type { LogEntry } from "../../triggers/run.js";

import { ownTools, ownToolsGeneration } from "./tools.js";

/** What the server of a connection last said that it has. */
interface Listing {
  /** Of the connection that was asked: where it led, and as whom. */
  readonly identity: string | null;
  readonly generation: string;
  readonly tools: readonly ToolInterface[];
  /** The names of those that claim to only read. The generation says nothing of it, as no check goes by it. */
  readonly reading: ReadonlySet<string>;
  /** The same in each answer until a question fails. */
  readonly since: symbol;
}

const unseen = "unseen";

/** The same whatever the order of the members of a schema, which a server may write in another one each time. */
const generationOf = (tools: readonly ToolInterface[]) =>
  digestOf(
    JSON.stringify(
      tools.map(({ tool, description, schemaTier, ...given }) => [
        ...[tool, description, schemaTier ?? null],
        interfaceDigest(given),
      ]),
    ),
  );

function interfaceOf(prefix: string, { contract, schemaTier }: HostTool): ToolInterface {
  const { name, description, input, output } = contract;
  return { tool: name.slice(prefix.length), description, input, output, ...(schemaTier && { schemaTier }) };
}

/**
 * What the tools of the installed connections take and give. Each server is asked anew for each check, over the
 * connection that is installed. The last answer of each is kept in memory: it stands in while the server cannot be
 * asked, and is what the context of a check says of the connection.
 */
export class InstalledContracts implements ContractSource {
  readonly #live: Pick<GuardedInstallation, "prepare">;
  readonly #log: (entry: LogEntry) => void;
  readonly #closing: AbortSignal;
  readonly #listings = new Map<ObjectId, Listing>();
  /** Those that could not be asked the last time, which the log has. */
  readonly #failing = new Set<ObjectId>();

  /** With `closing` whatever is asked ends, and nothing is asked any more. */
  constructor(live: Pick<GuardedInstallation, "prepare">, log: (entry: LogEntry) => void, closing: AbortSignal) {
    this.#live = live;
    this.#log = log;
    this.#closing = closing;
  }

  /** Another text whenever the tools of the connection may be others. */
  generationOf(connection: SavedConnection) {
    return this.lastOf(connection)?.generation ?? unseen;
  }

  /** Another one once the connection answers again, and nothing if the last question to it failed or there was none. */
  answeringSince(connection: SavedConnection) {
    return this.#failing.has(connection.id) ? undefined : this.lastOf(connection)?.since;
  }

  /** What the connection told as it is now, and not as another account or from elsewhere. */
  lastOf(connection: SavedConnection) {
    const listing = this.#listings.get(connection.id);
    return listing?.identity === usedIdentity(connection) ? listing : undefined;
  }

  builtins(ids: readonly ObjectId[]) {
    const tools = ownTools.filter(({ id }) => ids.includes(id)).map(({ id, tool }) => ({ id, ...tool.contract }));
    return Promise.resolve({ generation: ownToolsGeneration, tools });
  }

  async connection(
    { id, destination, contracts }: Pick<AskedConnection, "id" | "destination" | "contracts">,
    signal: AbortSignal,
  ): Promise<ConnectionAnswer> {
    const listed = await this.ask(id, signal);
    const known = listed ?? this.#listings.get(id);
    // One that could not be asked now counts only if the check goes by what it said then.
    if (!known || (!listed && known.generation !== contracts)) {
      return { state: "unknown" };
    }
    return { state: listed ? "listed" : "seen", destination, contracts: known.generation, tools: known.tools };
  }

  /** Ask the server of a connection, and tell the log the first time that it cannot be. */
  async ask(id: ObjectId, signal: AbortSignal): Promise<Listing | undefined> {
    try {
      const told = await this.#list(id, AbortSignal.any([signal, this.#closing]));
      const before = this.#failing.delete(id) ? undefined : this.#listings.get(id);
      const listing = { ...told, since: before?.since ?? Symbol(id) };
      this.#listings.set(id, listing);
      return listing;
    } catch {
      // What the source says can have a URL or a credential.
      if (!this.#closing.aborted && !this.#failing.has(id)) {
        this.#failing.add(id);
        this.#log({ level: "error", msg: "tools not listed", connectionId: id, code: codes.unavailable });
      }
      return undefined;
    }
  }

  async #list(id: ObjectId, signal: AbortSignal): Promise<Omit<Listing, "since">> {
    const held = this.#live.prepare([gateIds.connection(id)]);
    const source = held?.sources.find(({ name }) => name === id);
    if (!held || !source) {
      held?.release();
      throw new QuasitError(codes.unavailable, "The connection is not installed");
    }
    const requireReady = () => {
      if (!held.isReady()) {
        throw new QuasitError(codes.unavailable, "The connection was replaced");
      }
    };
    const scope = { connection: id, signal, setUp: () => Promise.resolve(requireReady) };
    const { result, settled } = within(scope, async ending => {
      const listed = await listTools(source, ending);
      requireReady();
      return listed;
    });
    void settled.finally(() => {
      held.release();
    });
    const prefix = `${id}/`;
    const given = [...(await result).values()];
    const tools = given.map(tool => interfaceOf(prefix, tool));
    tools.sort((one, other) => (one.tool < other.tool ? -1 : 1));
    const reading = new Set(given.flatMap(one => (one.readOnly ? [one.contract.name.slice(prefix.length)] : [])));
    return { identity: held.identity(id), generation: generationOf(tools), tools, reading };
  }
}
