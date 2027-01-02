import { type HostTool, ToolError, type ToolSource } from "@quasit/core";

import { type Called, calledIn } from "../../durable/admission/called.js";
import type { RunSelectors } from "../../durable/admission/selectors.js";
import type { RunConnections } from "../../durable/discovery/reach.js";
import type { GuardedInstallation } from "../../durable/discovery/sending/drivers.js";
import { unavailable } from "../../durable/discovery/sources.js";
import { gateIds } from "../activate/decide/gates.js";

/** A source that tells models and tasks what its connection is called. Its driver knows only the ID. */
function telling(source: ToolSource, told: Called["told"]): ToolSource {
  const toolOf = (tool: HostTool): HostTool => ({
    ...tool,
    contract: { ...tool.contract, description: told(tool.contract.description) },
    execute: (...given) =>
      tool.execute(...given).catch((error: unknown) => {
        throw error instanceof ToolError ? new ToolError(told(error.message)) : error;
      }),
  });
  return { ...source, list: async signal => (await source.list(signal)).map(toolOf) };
}

/** The ID of each connection that the run may call. */
const usedIds = ({ tasks }: Pick<RunSelectors, "tasks">): readonly string[] => [
  ...new Set(
    tasks.flatMap(({ bindings }) =>
      bindings.flatMap(({ allowed, target }) => (allowed && target.kind === "connection" ? [target.id] : [])),
    ),
  ),
];

/**
 * The live connections as one run has them, each of which its admission let it call. One that is not there any more is
 * unavailable at once: nothing may ever open its gate again.
 */
export function runConnections(
  connections: GuardedInstallation,
  selectors: Pick<RunSelectors, "tasks">,
): RunConnections {
  const ids = usedIds(selectors);
  const { told } = calledIn(selectors);
  const { gates } = connections;
  const acquire = () => {
    const lease = connections.lease(ids);
    return { ...lease, sources: lease.sources.map(source => telling(source, told)) };
  };
  const prepare: RunConnections["gates"]["prepare"] = (closure, held) => {
    if (closure.some(gates.isAbsent)) {
      held().release();
      throw unavailable();
    }
    return gates.prepare(closure, held);
  };
  return {
    holder: { ...connections, acquire },
    gates: { prepare },
    closureOf: id => [gateIds.connection(id)],
  };
}
