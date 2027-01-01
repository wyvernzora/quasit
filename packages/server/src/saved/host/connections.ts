import { type HostTool, namespace, sourceTools, ToolError, type ToolSource } from "@quasit/core";

import type { RunSelectors } from "../../durable/admission/selectors.js";
import type { RunConnections } from "../../durable/discovery/reach.js";
import type { GuardedInstallation } from "../../durable/discovery/sending/drivers.js";
import { sendingAs } from "../../durable/discovery/sending/scope.js";
import { unavailable } from "../../durable/discovery/sources.js";
import { gateIds } from "../activate/decide/gates.js";

/** The ID of each connection that the run may call, by the name that the connection had when the run was admitted. */
const usedIds = ({ tasks }: Pick<RunSelectors, "tasks">): ReadonlyMap<string, string> =>
  new Map(
    tasks.flatMap(({ bindings }) =>
      bindings.flatMap(({ allowed, target, name }) => {
        const connection = allowed && target.kind === "connection" ? namespace(name) : undefined;
        return connection === undefined ? [] : [[connection, target.id] as const];
      }),
    ),
  );

/** The source of a connection, which has the tools of its ID, as the source of its name in the run. */
function renamed(source: ToolSource, inRun: string): ToolSource {
  const inDriver = source.name;
  const naming = { inRun, inDriver };
  // A driver tells the name that it was given in what it says of a tool.
  const withName = (text: string) => text.replaceAll(inDriver, () => inRun);
  const toolOf = (tool: HostTool): HostTool => ({
    ...tool,
    contract: {
      ...tool.contract,
      name: inRun + tool.contract.name.slice(inDriver.length),
      description: withName(tool.contract.description),
    },
    execute: (...given) =>
      sendingAs(naming, () => tool.execute(...given)).catch((error: unknown) => {
        throw error instanceof ToolError ? new ToolError(withName(error.message)) : error;
      }),
  });
  const list = async (signal: AbortSignal) => {
    const listed = await sendingAs(naming, () => source.list(signal));
    return [...sourceTools(inDriver, listed).values()].map(toolOf);
  };
  return { name: inRun, list };
}

/** Hold what is there now of these connections, each under its name in the run. */
function acquire(connections: GuardedInstallation, ids: ReadonlyMap<string, string>) {
  const lease = connections.lease([...ids.values()]);
  const idOf = (name: string) => ids.get(name) ?? "";
  return {
    ...lease,
    sources: [...ids].flatMap(([name, id]) =>
      lease.sources.filter(source => source.name === id).map(source => renamed(source, name)),
    ),
    identity: (name: string) => lease.identity(idOf(name)),
    isCurrent: (name: string) => lease.isCurrent(idOf(name)),
  };
}

/**
 * The live connections as one run knows them. It has each by the name that it was admitted with, while they are held,
 * shut and asked for their tools by their IDs, so that a run goes on when a connection gets another name. Nothing else
 * needs to know of it.
 *
 * A connection that is not there any more is unavailable at once: nothing may ever open its gate again.
 */
export function runConnections(
  connections: GuardedInstallation,
  selectors: Pick<RunSelectors, "tasks">,
): RunConnections {
  const ids = usedIds(selectors);
  const { gates } = connections;
  const prepare: RunConnections["gates"]["prepare"] = (closure, held) => {
    if (closure.some(gates.isAbsent)) {
      held().release();
      throw unavailable();
    }
    return gates.prepare(closure, held);
  };
  return {
    holder: { ...connections, acquire: () => acquire(connections, ids) },
    gates: { prepare },
    closureOf: name => [gateIds.connection(ids.get(name) ?? "")],
  };
}
