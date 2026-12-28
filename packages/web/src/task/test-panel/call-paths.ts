import { type CallNode, type ContractsAnswer, mayCall } from "../../tasks/may-call.js";
import type { Problem } from "../../settings/document.js";
import type { TaskEntry } from "../../tasks/entries.js";

/** One way a run of a task can reach a target: the target's facts and where it sits under the task. */
export interface CallPath {
  /** The targets from the task down to this one, joined by " › ", which names the row. */
  readonly key: string;
  readonly node: CallNode;
  readonly depth: number;
  /** The row of the task that calls it, none for one the task itself may call. */
  readonly parent: string | undefined;
  /** A task already above it on its path, drawn once more and not followed. */
  readonly loop: boolean;
  /** A task that runs the prompt of an inference driver. */
  readonly prompt: boolean;
  /** A tool that does not declare itself read-only, which counts as one that writes. */
  readonly writes: boolean;
}

// ponytail: at most this many paths are listed, and past it the tasks are not followed; the upgrade lists each target
// once below the ceiling, so that every target can be set however many paths reach it.
export const pathCeiling = 300;

/**
 * Every path of the task's granted tree, depth first in the manifests' order, each target of a manifest once as
 * `mayCall` gives it: a task's own targets follow it, so a target two tasks may call is drawn under each, and tools
 * granted but never called are listed as the others are. A task already above itself on its path is not followed.
 * Tasks that grant each other have a number of paths that grows as a factorial, so the listing stops at the ceiling and
 * says that it was cut.
 */
export function callPaths(
  task: TaskEntry,
  tasks: readonly TaskEntry[],
  contracts: ContractsAnswer | undefined,
  problems: readonly Problem[],
): { rows: CallPath[]; cut: boolean } {
  const rows: CallPath[] = [];
  let cut = false;
  const walk = (entry: TaskEntry, parent: string | undefined, depth: number, seen: readonly string[]) => {
    for (const node of mayCall(entry, tasks, contracts, problems)) {
      if (rows.length === pathCeiling) {
        cut = true;
        return;
      }
      const key = parent === undefined ? node.target : parent + " › " + node.target;
      const loop = seen.includes(node.target);
      const called = tasks.find(each => each.name === node.task);
      const writes = !called && contracts?.tools.find(tool => tool.name === node.target)?.readOnly !== true;
      rows.push({ key, node, depth, parent, loop, prompt: called?.driver === "inference", writes });
      if (called && !loop) {
        walk(called, key, depth + 1, [...seen, node.target]);
      }
    }
  };
  walk(task, undefined, 0, [task.name]);
  return { rows, cut };
}
