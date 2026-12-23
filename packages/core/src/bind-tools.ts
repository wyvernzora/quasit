import { isDeepStrictEqual } from "node:util";

import type { TaskRevision, Contract, ToolBinding } from "./task.js";
import { compileForeignSchema } from "./compile-foreign-schema.js";
import { compileSchema } from "./compile-schema.js";
import { codes, QuasitError } from "./errors.js";
import type { HostTool } from "./invocation.js";
import { pinBinding, type Pin } from "./pin-input.js";
import type { resolveTask } from "./resolve-task.js";

export type ToolTarget = { kind: "task"; revision: string; contract: Contract } | { kind: "host"; contract: Contract };

/** Authorize a specific edge of the pinned call graph. Only an explicit true grants it. */
export type ToolPolicy = (caller: TaskRevision, binding: ToolBinding, target: ToolTarget) => boolean;

export function hostRegistry(tools: readonly HostTool[]) {
  const hosts = new Map<string, HostTool>();
  for (const tool of tools) {
    const contract = structuredClone(tool.contract);
    if (!contract.name || hosts.has(contract.name) || typeof tool.execute !== "function")
      throw new QuasitError(codes.invalid, "Invalid or duplicate host tool: " + contract.name);
    const foreign = tool.schemaTier === "foreign" && { schemaTier: tool.schemaTier };
    const driver = typeof tool.driver === "string" && { driver: tool.driver };
    hosts.set(contract.name, { contract, ...driver, ...foreign, execute: tool.execute.bind(tool) });
  }
  return hosts;
}

/** Compile a tool's input and output schemas as a run that binds it does, by its schema tier. Throws if either fails. */
export function compileContract(tool: HostTool) {
  const compile = tool.schemaTier === "foreign" ? compileForeignSchema : compileSchema;
  return { input: compile(tool.contract.input, "/input"), output: compile(tool.contract.output, "/output") };
}

/** A contract that a source listed is the source's fault. Its error can carry server text, so only the name shows. */
function bindHost(tool: HostTool, source: string | undefined) {
  try {
    return { tool, ...compileContract(tool) };
  } catch (error) {
    if (source === undefined) throw error;
    throw new QuasitError(codes.unavailable, "Tool source unavailable: " + source);
  }
}

export type BoundTask = ReturnType<typeof resolveTask> & { bindings: ReadonlyMap<string, BoundTool> };
export type BoundTool = (BoundTask | ReturnType<typeof bindHost>) & { readonly pin?: Pin };

function compatible(binding: ToolBinding, target: ToolTarget) {
  if (binding.revision !== undefined && (target.kind !== "task" || target.revision !== binding.revision)) return false;
  const { expected } = binding;
  const { input, output } = target.contract;
  return !expected || (isDeepStrictEqual(expected.input, input) && isDeepStrictEqual(expected.output, output));
}

interface RunBindings {
  tasks: ReadonlyMap<string, TaskRevision>;
  hosts: ReadonlyMap<string, HostTool>;
  resolve(name: string): ReturnType<typeof resolveTask>;
  policy: ToolPolicy | undefined;
  /** The source that listed a host tool for this run, if any. */
  origin?(name: string): string | undefined;
}

/** Resolve the entire reachable graph before opening any execution, including unused branches. */
export function bindTools(root: ReturnType<typeof resolveTask>, run: RunBindings): BoundTask {
  const cache = new Map<string, BoundTool>();
  const path = new Set<string>();

  function visit(resolved: ReturnType<typeof resolveTask>): BoundTask {
    const { task } = resolved;
    const { name, tools } = task.manifest;
    if (path.has(name)) throw new QuasitError(codes.invalid, "Cyclic tool binding: " + name);
    path.add(name);
    const bindings = new Map<string, BoundTool>();
    for (const binding of tools ?? []) {
      const { alias, target } = binding;
      if (alias === "submit_response" || !/^[a-zA-Z0-9_-]{1,64}$/.test(alias) || bindings.has(alias))
        throw new QuasitError(codes.invalid, "Invalid or duplicate alias: " + alias);
      const child = run.tasks.get(target);
      const host = run.hosts.get(target);
      let descriptor: ToolTarget;
      if (child && !host) descriptor = { kind: "task", revision: child.revision, contract: child.manifest };
      else if (host && !child) descriptor = { kind: "host", contract: host.contract };
      else throw new QuasitError(codes.unavailable, "Missing or ambiguous tool: " + target);
      if (!compatible(binding, descriptor)) throw new QuasitError(codes.invalid, "Incompatible tool: " + alias);
      // The policy can reach the binding through the caller's manifest too, so the pins come from a copy taken first.
      const granted = structuredClone(binding);
      if (run.policy?.(task, structuredClone(granted), structuredClone(descriptor)) !== true)
        throw new QuasitError(codes.tool, "Tool not granted: " + alias);
      const bound = cache.get(target) ?? (host ? bindHost(host, run.origin?.(target)) : visit(run.resolve(target)));
      cache.set(target, bound);
      bindings.set(alias, pinBinding(bound, granted, descriptor.contract.input, host?.schemaTier));
    }
    path.delete(name);
    return { ...resolved, bindings };
  }

  return visit(root);
}
