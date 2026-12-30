import { codes, namespace, QuasitError, type TaskRevision, type TaskSnapshot, type ToolBinding } from "@quasit/core";

import { writingTools } from "../../engine/tools/writers.js";

export type Tasks = TaskSnapshot["tasks"];

/** The one task driver that the host of durable runs has. */
const durableDriver = "typescript";

/**
 * The root and every task that its bindings lead to, the root first. A target that is no task is a tool of another
 * source. Refuses a run that can reach what the host of durable runs does not have, whatever its test plan would answer.
 */
export function reachedTasks(tasks: Tasks, name: string): TaskRevision[] {
  const root = tasks.get(name);
  if (!root) {
    throw new QuasitError(codes.unavailable, "Unknown task: " + name);
  }
  // The walk also visits what is added on the way, each task once.
  const reached = new Set([root]);
  for (const { manifest } of reached) {
    const { driver, tools = [] } = manifest;
    if (driver !== durableDriver) {
      throw unsupported(`Task ${manifest.name} runs on the driver ${driver}. A durable run has only ${durableDriver}`);
    }
    for (const { target } of tools) {
      const child = tasks.get(target);
      if (child) {
        reached.add(child);
      } else if (writingTools.has(target)) {
        throw unsupported(`Task ${manifest.name} uses ${target}. A durable run cannot use a tool that writes`);
      }
    }
  }
  return [...reached];
}

const unsupported = (message: string) => new QuasitError(codes.invalid, message);

/** One binding of a task that the run reaches. */
export interface Edge {
  readonly caller: TaskRevision;
  readonly binding: ToolBinding;
}

/** The tasks that a run reaches, the root first, among all of its snapshot. */
export interface Graph {
  readonly reached: readonly TaskRevision[];
  readonly tasks: Tasks;
}

/** What the run's bindings lead to, each in the order in which the run reaches it. */
export function edgesOf({ reached, tasks }: Graph, isHostTool: (name: string) => boolean) {
  const hosts = new Set<string>();
  /** To one task or one of the host's own tools. A name that both have is ambiguous, and in neither list. */
  const resolved: Edge[] = [];
  /** To what only another source may have. */
  const unresolved: Edge[] = [];
  for (const caller of reached) {
    for (const binding of caller.manifest.tools ?? []) {
      const { target } = binding;
      const isHost = isHostTool(target);
      if (isHost) {
        hosts.add(target);
      }
      if (tasks.has(target) !== isHost) {
        resolved.push({ caller, binding });
      } else if (!isHost) {
        unresolved.push({ caller, binding });
      }
    }
  }
  return { hosts: [...hosts], resolved, unresolved };
}

/** Those of the bindings that lead into the namespace of the source. */
export const edgesInto = (source: string, edges: readonly Edge[]) =>
  edges.filter(({ binding }) => namespace(binding.target) === source);
