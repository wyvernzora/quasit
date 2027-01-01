import type { RunConnections } from "../../../dist/durable/discovery/reach.js";
import { prepare } from "../../../dist/saved/install/preparation.js";

/** Connections of which each depends on one thing, which is ready from the start and stays so. */
export function readyConnections(holder: Pick<RunConnections["holder"], "acquire">): RunConnections {
  const dependencies = new Map([["account", { access: Symbol("account") }]]) as never;
  return {
    holder: holder as RunConnections["holder"],
    gates: { prepare: (closure, acquire) => prepare(dependencies, closure, acquire) },
    closureOf: () => ["account"],
  };
}
