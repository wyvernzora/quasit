import { codes, QuasitError, type TaskRevision, type TaskSnapshot } from "@quasit/core";

import { writingTools } from "../../engine/tools/writers.js";

type Tasks = TaskSnapshot["tasks"];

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
