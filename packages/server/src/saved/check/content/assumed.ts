import { type BindingCheck, checkBindings, type HostTool, type TaskRevision } from "@quasit/core";

import type { ProjectedBinding } from "../../link/project.js";
import type { KnownConnection } from "../job.js";
import type { UnresolvedEdge } from "../result.js";

import { connectionTool, registryOf } from "./registry.js";

/** The interface to hold a binding to while nobody can ask the server of its connection. */
export interface Assumption {
  readonly tool: HostTool;
  readonly basis: UnresolvedEdge["basis"];
}

/** Nothing if its author pinned none and none was seen. */
export function assumption(
  { binding, target }: ProjectedBinding,
  connections: readonly KnownConnection[],
): Assumption | undefined {
  const connection = connections.find(({ id }) => id === target.id);
  if (target.kind !== "connection" || !connection) {
    return undefined;
  }
  const { tool } = target;
  const { expected } = binding;
  const basis = expected ? "pinned" : "same destination";
  const seen = connection.tools.find(known => known.tool === tool);
  if (seen) {
    // Held to what was seen, so that a pinned interface that is known to differ is a fault.
    return { tool: connectionTool(connection.id, seen), basis };
  }
  const pinned = expected && { ...expected, description: "", tool, schemaTier: "foreign" as const };
  return pinned && { tool: connectionTool(connection.id, pinned), basis };
}

/** Bind one tool of `caller` to an interface that nobody listed. Alone, since each binding can pin another one. */
export function checkAssumed(
  { manifest, ...caller }: TaskRevision,
  { binding }: ProjectedBinding,
  { tool }: Assumption,
): BindingCheck | undefined {
  const { name } = manifest;
  const tasks = new Map([[name, { ...caller, manifest: { ...manifest, tools: [binding] } }]]);
  return checkBindings({ ...registryOf({ builtins: [], connections: [] }), tasks, tools: [tool] }).get(name)?.[0];
}
