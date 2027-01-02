import type { TaskRevision, Contract, TaskLimits, ToolBinding } from "../task/manifest.js";
import { compileForeignSchema } from "../schema/foreign/compile.js";
import { compileSchema } from "../schema/compile.js";
import { codes, QuasitError } from "../errors.js";
import type { HostTool } from "../invocation/interface.js";
import type { JsonObject } from "../json.js";
import type { resolveTask } from "../task/resolve.js";
import type { CallMode } from "../test-run/plan.js";

import { pinBinding, type Pin } from "./pin.js";
import { bindEdge, type EdgeRun } from "./edge.js";

export type ToolTarget = { kind: "task"; revision: string; contract: Contract } | { kind: "host"; contract: Contract };

/** Authorize a specific edge of the pinned call graph. Only an explicit true grants it. */
export type ToolPolicy = (caller: TaskRevision, binding: ToolBinding, target: ToolTarget) => boolean;

/** Where a call is in its run, and when the task issued it, both the same in every evaluation of the run. */
export interface IssuedCall {
  /** As the journal has it. */
  readonly path: string;
  /** The recorded time of its open, in whole milliseconds since the epoch. The call can be made long after. */
  readonly at: number;
}

/** A host tool as the calls of one binding execute it. */
export interface EdgeTool extends Omit<HostTool, "execute"> {
  /**
   * `refuseStopped` throws once the task that made this call was stopped or its time is over, also if the process was
   * too busy for `signal` to abort. Ask it right before anything is sent, with nothing awaited between. Only an
   * evaluated run has a journal and with it `issued`.
   */
  execute(input: JsonObject, signal: AbortSignal, refuseStopped: () => void, issued?: IssuedCall): Promise<JsonObject>;
}

/**
 * Stands between one binding and the host tool it leads to. Only the `execute` of what it answers is used, for the calls
 * of this binding alone.
 */
export type EdgeDecorator = (caller: TaskRevision, binding: ToolBinding, tool: HostTool) => EdgeTool;

export function hostRegistry(tools: readonly HostTool[]) {
  const hosts = new Map<string, HostTool>();
  for (const tool of tools) {
    const contract = structuredClone(tool.contract);
    if (!contract.name || hosts.has(contract.name) || typeof tool.execute !== "function") {
      throw new QuasitError(codes.invalid, "Invalid or duplicate host tool: " + contract.name);
    }
    const foreign = tool.schemaTier === "foreign" && { schemaTier: tool.schemaTier };
    const driver = typeof tool.driver === "string" && { driver: tool.driver };
    const readOnly = tool.readOnly === true && { readOnly: true as const };
    const asksPerson = tool.asksPerson === true && { asksPerson: true as const };
    const run = tool.execute.bind(tool);
    // A tool can have further parameters of its own, so it gets no other argument.
    const execute: HostTool["execute"] = (input, signal) => run(input, signal);
    hosts.set(contract.name, { contract, ...driver, ...foreign, ...readOnly, ...asksPerson, execute });
  }
  return hosts;
}

/** Compile a tool's input and output schemas as a run that binds it does, by its schema tier. Throws if either fails. */
export function compileContract(tool: HostTool) {
  const compile = tool.schemaTier === "foreign" ? compileForeignSchema : compileSchema;
  return { input: compile(tool.contract.input, "/input"), output: compile(tool.contract.output, "/output") };
}

/** A contract that a source listed is the source's fault. Its error can carry server text, so only the name shows. */
export function bindHost(tool: HostTool, source: string | undefined) {
  try {
    return { tool, ...(source !== undefined && { source }), ...compileContract(tool) };
  } catch (error) {
    if (source === undefined) {
      throw error;
    }
    throw new QuasitError(codes.unavailable, "Tool source unavailable: " + source);
  }
}

type BoundHost = ReturnType<typeof bindHost>;
export type BoundTask = ReturnType<typeof resolveTask> & { bindings: ReadonlyMap<string, BoundTool> };
/**
 * A host tool, or in a test run an answered call, which then keeps the revision of the task it answers for and the
 * limits of its manifest.
 */
export type HostBinding = Omit<BoundHost, "tool"> & {
  readonly tool: EdgeTool;
  readonly revision?: string;
  readonly limits?: Readonly<Partial<TaskLimits>> | undefined;
};
export type BoundTool = (BoundTask | HostBinding) & { readonly pin?: Pin; readonly mode?: CallMode };

/** The target as this one binding calls it. The bound target itself is shared by every binding of it. */
function decorated(
  bound: BoundTask | BoundHost,
  caller: TaskRevision,
  binding: ToolBinding,
  decorate: EdgeDecorator,
): BoundTool {
  if ("task" in bound || "unlisted" in bound.tool) {
    return bound;
  }
  const { tool } = bound;
  const own = decorate(caller, structuredClone(binding), { ...tool, contract: structuredClone(tool.contract) });
  return { ...bound, tool: { ...tool, execute: own.execute.bind(own) } };
}

interface RunBindings extends EdgeRun {
  resolve(name: string): ReturnType<typeof resolveTask>;
  /** The source that listed a host tool for this run, if any. */
  origin?(name: string): string | undefined;
  readonly decorateEdge?: EdgeDecorator | undefined;
}

/** Resolve the entire reachable graph before opening any execution, including unused branches. */
export function bindTools(root: ReturnType<typeof resolveTask>, run: RunBindings): BoundTask {
  const cache = new Map<string, BoundTask | BoundHost>();
  const path = new Set<string>();

  function visit(resolved: ReturnType<typeof resolveTask>): BoundTask {
    const { task } = resolved;
    const { name, tools } = task.manifest;
    if (path.has(name)) {
      throw new QuasitError(codes.invalid, "Cyclic tool binding: " + name);
    }
    path.add(name);
    const bindings = new Map<string, BoundTool>();
    for (const binding of tools ?? []) {
      const { target } = binding;
      const { descriptor, granted, host } = bindEdge(task, binding, bindings, run);
      const bound = cache.get(target) ?? (host ? bindHost(host, run.origin?.(target)) : visit(run.resolve(target)));
      cache.set(target, bound);
      const edge = run.decorateEdge ? decorated(bound, task, granted, run.decorateEdge) : bound;
      bindings.set(binding.alias, pinBinding(edge, granted, descriptor.contract.input, host?.schemaTier));
    }
    path.delete(name);
    return { ...resolved, bindings };
  }

  return visit(root);
}
