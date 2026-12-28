import type { Contract, TaskRevision, ToolBinding } from "../task/manifest.js";
import type { TaskDriver } from "../task/driver.js";
import { codes, QuasitError } from "../errors.js";
import type { HostTool, SchemaTier } from "../invocation/interface.js";
import { resolveTask } from "../task/resolve.js";
import { namespace } from "../tools/source.js";

import { pinBinding } from "./pin.js";
import { bindHost, hostRegistry, type ToolPolicy } from "./tools.js";
import { bindEdge } from "./edge.js";

type Code = (typeof codes)[keyof typeof codes];

/** How one binding fares, by its index in the manifest's `tools`. */
export type BindingCheck =
  /** It binds. `contract` is the target's as the caller sees it: its input without the pinned properties. */
  | { readonly status: "bound"; readonly contract: Contract; readonly schemaTier?: SchemaTier }
  /** Its target lies in the namespace of a source that could not be asked, so nothing about it is known. */
  | { readonly status: "unverified" }
  /** A run that binds it fails with `code`. `pin` says whether the pinned input is at fault. */
  | { readonly status: "failed"; readonly code: Code; readonly message: string; readonly pin: boolean };

export interface BindingChecks {
  readonly tasks: ReadonlyMap<string, TaskRevision>;
  readonly drivers: Readonly<Record<string, TaskDriver>>;
  readonly tools?: readonly HostTool[];
  /** What each tool source listed, as `sourceTools` returns it, or undefined for a source that could not be asked. */
  readonly listed?: ReadonlyMap<string, readonly HostTool[] | undefined>;
  readonly policy?: ToolPolicy;
}

/**
 * Check every binding of every task, each on its own, exactly as a run that reaches it binds it, so that one answer can
 * hold every failure of a workspace where a run stops at the first. The run's own steps apply in its order: the edge,
 * then the target, a task's schemas and driver or a tool's contract, then a cycle back to the caller, then the pins.
 * Nothing is executed and no source is asked.
 */
export function checkBindings({ tasks, drivers, tools = [], listed = new Map(), policy }: BindingChecks) {
  const registry = new Map(Object.entries(drivers));
  const hosts = hostRegistry(tools);
  const unreachable = new Set<string>();
  // A listed tool whose contract does not compile fails as its source, as in a run.
  const origin = new Map<string, string>();
  for (const [source, list] of listed)
    if (!list) unreachable.add(source);
    else
      for (const tool of list) {
        hosts.set(tool.contract.name, tool);
        origin.set(tool.contract.name, source);
      }
  const edges = (name: string) =>
    (tasks.get(name)?.manifest.tools ?? []).map(({ target }) => target).filter(t => tasks.has(t) && !hosts.has(t));
  // Whether `to` is reachable from `from`, which a run that binds the edge to `from` would walk into again.
  function reaches(from: string, to: string) {
    const seen = new Set([from]);
    for (const name of seen)
      for (const next of edges(name))
        if (next === to) return true;
        else seen.add(next);
    return false;
  }
  function check(task: TaskRevision, binding: ToolBinding, index: number): BindingCheck {
    const { target } = binding;
    const owner = namespace(target);
    if (!tasks.has(target) && !hosts.has(target) && owner !== undefined && unreachable.has(owner))
      return { status: "unverified" };
    const aliases = new Set(task.manifest.tools?.slice(0, index).map(({ alias }) => alias));
    let pin = false;
    try {
      const { descriptor, granted, host } = bindEdge(task, binding, aliases, { tasks, hosts, policy });
      const bound = host
        ? bindHost(host, origin.get(target))
        : { ...resolveTask(tasks, registry, target), bindings: new Map() };
      if (!host && reaches(target, task.manifest.name))
        throw new QuasitError(codes.invalid, "Cyclic tool binding: " + task.manifest.name);
      pin = true;
      const pinned = pinBinding(bound, granted, descriptor.contract.input, host?.schemaTier);
      const { description, input, output } = descriptor.contract;
      const contract = { name: target, description, input: pinned.pin?.input ?? input, output };
      return { status: "bound", contract, ...(host?.schemaTier && { schemaTier: host.schemaTier }) };
    } catch (error) {
      const failed = error instanceof QuasitError ? error : new QuasitError(codes.internal, "Binding failed");
      return { status: "failed", code: failed.code, message: failed.message, pin };
    }
  }
  return new Map(
    Array.from(tasks.values(), task => [
      task.manifest.name,
      (task.manifest.tools ?? []).map((binding, i) => check(task, binding, i)),
    ]),
  );
}
