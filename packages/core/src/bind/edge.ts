import { isDeepStrictEqual } from "node:util";

import type { TaskRevision, ToolBinding } from "../task/manifest.js";
import { codes, QuasitError } from "../errors.js";
import type { HostTool } from "../invocation/interface.js";

import { copyBinding } from "./pin.js";
import type { ToolPolicy, ToolTarget } from "./tools.js";

function compatible(binding: ToolBinding, target: ToolTarget) {
  if (binding.revision !== undefined && (target.kind !== "task" || target.revision !== binding.revision)) {
    return false;
  }
  const { expected } = binding;
  const { input, output } = target.contract;
  return !expected || (isDeepStrictEqual(expected.input, input) && isDeepStrictEqual(expected.output, output));
}

function describeTarget(target: string, child: TaskRevision | undefined, host: HostTool | undefined): ToolTarget {
  if (child && !host) {
    // The rest of the manifest holds the pins of the child's own bindings, which nothing has checked yet.
    const { name, description, input, output } = child.manifest;
    return { kind: "task", revision: child.revision, contract: { name, description, input, output } };
  }
  if (host && !child) {
    return { kind: "host", contract: host.contract };
  }
  throw new QuasitError(codes.unavailable, "Missing or ambiguous tool: " + target);
}

/** What a run knows when it binds one edge: the tasks of its snapshot, its host tools and the host's policy. */
export interface EdgeRun {
  readonly tasks: ReadonlyMap<string, TaskRevision>;
  readonly hosts: ReadonlyMap<string, HostTool>;
  readonly policy: ToolPolicy | undefined;
}

/**
 * Check one binding of `task` up to the point where its target is bound: the alias, the target's existence, the
 * recorded `revision` and `expected` contract, that the pins are JSON data, and the policy, in that order. Throws the
 * run's failure. The pins are applied afterwards to the bound target, from `granted`, a copy taken before the policy
 * saw the binding.
 */
export function bindEdge(
  task: TaskRevision,
  binding: ToolBinding,
  taken: { has(alias: string): boolean },
  run: EdgeRun,
) {
  const { alias, target } = binding;
  if (alias === "submit_response" || !/^[a-zA-Z0-9_-]{1,64}$/.test(alias) || taken.has(alias)) {
    throw new QuasitError(codes.invalid, "Invalid or duplicate alias: " + alias);
  }
  const child = run.tasks.get(target);
  const host = run.hosts.get(target);
  const descriptor = describeTarget(target, child, host);
  if (!compatible(binding, descriptor)) {
    throw new QuasitError(codes.invalid, "Incompatible tool: " + alias);
  }
  // The policy can reach the binding through the caller's manifest too, so the pins come from a copy taken first.
  const granted = copyBinding(binding);
  if (run.policy?.(task, structuredClone(granted), structuredClone(descriptor)) !== true) {
    throw new QuasitError(codes.tool, "Tool not granted: " + alias);
  }
  return { descriptor, granted, host };
}
