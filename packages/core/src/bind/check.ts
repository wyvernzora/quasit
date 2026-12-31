import type { Contract, TaskRevision, ToolBinding } from "../task/manifest.js";
import type { TaskDriver } from "../task/driver.js";
import { codes, QuasitError } from "../errors.js";
import type { HostTool, SchemaTier } from "../invocation/interface.js";
import { resolveTask } from "../task/resolve.js";
import { namespace } from "../tools/source.js";

import { pinBinding, PinError } from "./pin.js";
import { bindHost, type BoundTool, hostRegistry, type ToolPolicy } from "./tools.js";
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
  const { unreachable, origin } = addListedTools(hosts, listed);
  const workspace: Workspace = { tasks, registry, hosts, policy, unreachable, origin, targets: new Map() };
  return new Map(
    Array.from(tasks.values(), task => [
      task.manifest.name,
      (task.manifest.tools ?? []).map((binding, i) => checkBinding(workspace, task, binding, i)),
    ]),
  );
}

interface Workspace {
  readonly tasks: ReadonlyMap<string, TaskRevision>;
  readonly registry: ReadonlyMap<string, TaskDriver>;
  readonly hosts: ReadonlyMap<string, HostTool>;
  readonly policy: ToolPolicy | undefined;
  readonly unreachable: ReadonlySet<string>;
  readonly origin: ReadonlyMap<string, string>;
  /** Those that were bound before. To compile the schemas of a target takes much longer than the rest of an edge. */
  readonly targets: Map<string, () => BoundTool>;
}

/** Add the tools each source listed to `hosts`. Returns the sources that could not be asked and each tool's source. */
function addListedTools(hosts: Map<string, HostTool>, listed: NonNullable<BindingChecks["listed"]>) {
  const unreachable = new Set<string>();
  // A listed tool whose contract does not compile fails as its source, as in a run.
  const origin = new Map<string, string>();
  for (const [source, list] of listed) {
    if (!list) {
      unreachable.add(source);
    } else {
      for (const tool of list) {
        hosts.set(tool.contract.name, tool);
        origin.set(tool.contract.name, source);
      }
    }
  }
  return { unreachable, origin };
}

function edges({ tasks, hosts }: Workspace, name: string) {
  return (tasks.get(name)?.manifest.tools ?? [])
    .map(({ target }) => target)
    .filter(child => tasks.has(child) && !hosts.has(child));
}

// Whether `to` is reachable from `from`, which a run that binds the edge to `from` would walk into again.
function reaches(workspace: Workspace, from: string, to: string) {
  const reached = new Set([from]);
  for (const name of reached) {
    for (const next of edges(workspace, name)) {
      if (next === to) {
        return true;
      } else {
        reached.add(next);
      }
    }
  }
  return false;
}

function checkBinding(workspace: Workspace, task: TaskRevision, binding: ToolBinding, index: number): BindingCheck {
  const { target } = binding;
  if (unverified(workspace, target)) {
    return { status: "unverified" };
  }
  const aliases = new Set(task.manifest.tools?.slice(0, index).map(({ alias }) => alias));
  try {
    return bindChecked(workspace, { task, binding, target, aliases });
  } catch (error) {
    const failed = error instanceof QuasitError ? error : new QuasitError(codes.internal, "Binding failed");
    return { status: "failed", code: failed.code, message: failed.message, pin: error instanceof PinError };
  }
}

function unverified({ tasks, hosts, unreachable }: Workspace, target: string) {
  const owner = namespace(target);
  return !tasks.has(target) && !hosts.has(target) && owner !== undefined && unreachable.has(owner);
}

interface CheckedEdge {
  readonly task: TaskRevision;
  readonly binding: ToolBinding;
  readonly target: string;
  readonly aliases: ReadonlySet<string>;
}

/** Bind a target as a run does. It is bound once, and fails each of its bindings alike. */
function bindTarget({ tasks, hosts, registry, origin, targets }: Workspace, target: string): BoundTool {
  let bind = targets.get(target);
  if (!bind) {
    bind = settled(() => {
      const host = hosts.get(target);
      return host
        ? bindHost(host, origin.get(target))
        : { ...resolveTask(tasks, registry, target), bindings: new Map<string, BoundTool>() };
    });
    targets.set(target, bind);
  }
  return bind();
}

/** Does `work` now, and answers or throws what came of it each time. */
function settled<Result>(work: () => Result): () => Result {
  try {
    const result = work();
    return () => result;
  } catch (error) {
    return () => {
      throw error;
    };
  }
}

/** Bind one edge as a run does. */
function bindChecked(workspace: Workspace, edge: CheckedEdge): BindingCheck {
  const { tasks, hosts, policy } = workspace;
  const { task, binding, target, aliases } = edge;
  const { descriptor, granted, host } = bindEdge(task, binding, aliases, { tasks, hosts, policy });
  const bound = bindTarget(workspace, target);
  if (!host && reaches(workspace, target, task.manifest.name)) {
    throw new QuasitError(codes.invalid, "Cyclic tool binding: " + task.manifest.name);
  }
  const pinned = pinBinding(bound, granted, descriptor.contract.input, host?.schemaTier);
  const { description, input, output } = descriptor.contract;
  const contract = { name: target, description, input: pinned.pin?.input ?? input, output };
  return { status: "bound", contract, ...(host?.schemaTier && { schemaTier: host.schemaTier }) };
}
