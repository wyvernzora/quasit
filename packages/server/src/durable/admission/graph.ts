import { codes, namespace, QuasitError, type TaskRevision, type TaskSnapshot, type ToolBinding } from "@quasit/core";

import { localTools } from "../../engine/tools/local.js";
import type { Terms } from "../frames/kinds.js";

export type Tasks = TaskSnapshot["tasks"];

/** The task drivers that the host of durable runs has. */
const durableDrivers = ["typescript", "inference"];

/** Pi's client for its models opens connections of its own, so nothing could be asked of its requests. */
const uncheckedModels = "amazon-bedrock/";

/**
 * The root and every task that its bindings lead to, the root first. A target that is no task is a tool of another
 * source. Refuses a run that can reach a task that the host of durable runs cannot run.
 */
export function reachedTasks(tasks: Tasks, name: string): TaskRevision[] {
  const root = tasks.get(name);
  if (!root) {
    throw new QuasitError(codes.unavailable, "Unknown task: " + name);
  }
  // The walk also visits what is added on the way, each task once.
  const reached = new Set([root]);
  for (const task of reached) {
    refuseUnsupported(task);
    for (const { target } of task.manifest.tools ?? []) {
      const child = tasks.get(target);
      if (child) {
        reached.add(child);
      }
    }
  }
  return [...reached];
}

function refuseUnsupported({ manifest: { name, driver }, artifact }: TaskRevision) {
  if (!durableDrivers.includes(driver)) {
    throw unsupported(
      `Task ${name} runs on the driver ${driver}. A durable run has only ${durableDrivers.join(" and ")}`,
    );
  }
  const { model } = artifact.payload as { model?: unknown };
  if (driver === "inference" && typeof model === "string" && model.startsWith(uncheckedModels)) {
    throw unsupported(
      `Task ${name} asks a model of Amazon Bedrock, whose client sends by itself. A durable run could not check or charge its requests`,
    );
  }
}

export const unsupported = (message: string) => new QuasitError(codes.invalid, message);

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

/**
 * Refuse a run that can reach one of the server's own tools that is not registered, whatever a test plan would answer.
 * `hosts` are those that the run binds.
 */
export function refuseUnregistered({ reached }: Graph, hosts: Terms["hosts"], registered = localTools) {
  const own = new Set(hosts.map(({ contract }) => contract.name));
  for (const { manifest } of reached) {
    for (const { target } of manifest.tools ?? []) {
      if (own.has(target) && !registered.has(target)) {
        throw unsupported(
          `Task ${manifest.name} uses ${target}. A durable run cannot use a tool that is not registered`,
        );
      }
    }
  }
}

/** Those of the bindings that lead into the namespace of the source. */
export const edgesInto = (source: string, edges: readonly Edge[]) =>
  edges.filter(({ binding }) => namespace(binding.target) === source);
