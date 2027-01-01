import type { ToolList } from "@quasit/api/internal";
import type { Json } from "@quasit/core";

import { unlessAborted } from "../../durable/cancellation/gate.js";
import { encodeJson } from "../../durable/encode-json.js";
import { RecordRefusal } from "../../durable/refusal.js";
import type { SavedConnection } from "../../saved/activate/settings/form.js";
import { usedIdentity } from "../../saved/admit/access.js";
import { selectionLimits } from "../../saved/check/read/limits.js";

import type { InstalledContracts } from "./contracts.js";
import { ownTools } from "./tools.js";

type Contracts = Pick<InstalledContracts, "ask" | "lastOf">;
type Listing = NonNullable<ReturnType<Contracts["lastOf"]>>;
type ConnectionTools = ToolList["connections"][number];

const builtins = ownTools.map(({ id, tool: { contract, readOnly = false } }) => {
  const { name, description, input, output } = contract;
  return { id, name, description, input, output, readOnly };
});

const wireTools = ({ tools, reading }: Listing): ConnectionTools["tools"] =>
  tools.map(({ tool, description, input, output }) => ({
    ...{ name: tool, description, input, output },
    readOnly: reading.has(tool),
  }));

/** Leaves out the tools of each connection that have no room beside those before it, as in a check, or nest too deeply. */
function fitting(connections: readonly ConnectionTools[]) {
  let room = selectionLimits.contractBytes;
  return connections.map((one): ConnectionTools => {
    try {
      room -= Buffer.byteLength(encodeJson(one.tools as Json, room));
      return one;
    } catch (error) {
      if (error instanceof RecordRefusal) {
        return { ...one, state: "unknown", tools: [] };
      }
      throw error;
    }
  });
}

/**
 * Asks a connection once for all who look at the same time. An asking belongs to none of them, since a check can wait for
 * the same handshake, which ends with whoever began it.
 */
function sharedAsking(contracts: Contracts) {
  // By the identity, so that nobody waits for what the connection was before a change of the settings.
  const askings = new Map<string, ReturnType<Contracts["ask"]>>();
  return (connection: SavedConnection) => {
    const identity = usedIdentity(connection);
    const present = askings.get(identity);
    if (present) {
      return present;
    }
    const signal = AbortSignal.timeout(selectionLimits.contractTimeoutMs);
    const asking = contracts.ask(connection.id, signal).finally(() => askings.delete(identity));
    askings.set(identity, asking);
    return asking;
  };
}

/** Tells which tools there are. `connections` reads those of the live settings, in the order of their IDs. */
export function offeredTools(
  connections: () => Promise<readonly SavedConnection[]>,
  contracts: Contracts,
  waitingMs = 5_000,
) {
  const ask = sharedAsking(contracts);
  /** Of the connection as the settings have it. What another one answers that is installed meanwhile is not told. */
  const toolsOf = async (connection: SavedConnection, waiting: AbortSignal): Promise<ConnectionTools> => {
    const asked = await unlessAborted(waiting, ask(connection)).catch(() => undefined);
    const isPresent = asked?.identity === usedIdentity(connection);
    const known = isPresent ? asked : contracts.lastOf(connection);
    const state = isPresent ? "listed" : known ? "seen" : "unknown";
    return { connectionId: connection.id, state, tools: known ? wireTools(known) : [] };
  };
  return async (leaving: AbortSignal): Promise<ToolList> => {
    const live = await connections();
    leaving.throwIfAborted();
    const waiting = AbortSignal.any([leaving, AbortSignal.timeout(waitingMs)]);
    const told = await Promise.all(live.map(connection => toolsOf(connection, waiting)));
    return { builtins, connections: fitting(told) };
  };
}
