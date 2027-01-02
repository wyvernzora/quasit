import type { checkTest, SavedTask } from "@quasit/api/internal";

import { targetKey } from "../../draft/task-values.js";
import type { NamedTask } from "../../saved/members.js";
import type { CallNode } from "../../tasks/may-call.js";
import { grantsOf, type Known, readOnlyOf } from "../may-call/grants.js";

/** All that a test is, but for the snapshot that it is checked in. */
export type Asked = Omit<Parameters<typeof checkTest>[0], "snapshotId">;
export type Target = Asked["may"]["live"][number];

/** The task that is tested, with its tools as they are typed. */
export type Root = Pick<SavedTask, "taskId" | "tools">;

/** One way a run of a task can reach a target: the target's facts and where it sits under the task. */
export interface CallPath {
  /** What tells the row from every other: what is called from the task down to this one, by ID. */
  readonly key: string;
  /** The same path in names, joined by " › ", for the reader. */
  readonly path: string;
  /** What a mode and an answer are held by: the same for every row of one target, whatever it is called. */
  readonly id: string;
  readonly target: Target;
  readonly node: CallNode;
  readonly depth: number;
  /** The row of the task that calls it, none for one the task itself may call. */
  readonly parent: string | undefined;
  /** A task already above it on its path, drawn once more and not followed. */
  readonly loop: boolean;
  /** The task that it is, as the draft has it. */
  readonly task?: NamedTask | undefined;
  /** Whether the draft has no such task, or the settings no such connection. */
  readonly isMissing: boolean;
  /** A tool that is not known to only read, which counts as one that writes. */
  readonly writes: boolean;
}

export const isPrompt = (task: SavedTask | undefined) => task?.driver === "inference";

// shortcut: at most this many paths are listed, and past it the tasks are not followed; once somebody meets it, list
// each target once, so that every one can be set however many paths reach it.
export const pathCeiling = 300;

/** What a task may call, each target once. */
const targetsOf = (tools: Root["tools"], known: Known) =>
  new Map(grantsOf(tools, known).map(({ tool, node }) => [targetKey(tool.target), { tool, node }]));

const isMissing = ({ kind, id }: Target, { tasks, connections }: Known["linked"]) =>
  kind === "task"
    ? !tasks.has(id)
    : kind === "connection" && connections?.some(each => each.connectionId === id) === false;

const placeUnder = (parent: CallPath | undefined, id: string, name: string) =>
  parent
    ? { key: parent.key + id, path: parent.path + " › " + name, depth: parent.depth + 1, parent: parent.key }
    : { key: id, path: name, depth: 0, parent: undefined };

/**
 * Every path of what the task may call, depth first: a called task's own targets follow it, so a target that two tasks
 * may call is drawn under each. A task already above itself on its path is not followed. Tasks that call each other
 * have a number of paths that grows as a factorial, so the listing stops at the ceiling and says that it was cut.
 */
export function callPaths(root: Root, known: Known): { readonly rows: readonly CallPath[]; readonly cut: boolean } {
  const rows: CallPath[] = [];
  let cut = false;
  const walk = (tools: Root["tools"], parent: CallPath | undefined, above: readonly string[]) => {
    for (const [id, { tool, node }] of targetsOf(tools, known)) {
      if (rows.length === pathCeiling) {
        cut = true;
        return;
      }
      const { target } = tool;
      const task = target.kind === "task" ? known.linked.tasks.get(target.id) : undefined;
      const row: CallPath = {
        ...placeUnder(parent, id, node.target),
        ...{ id, target, node, task, loop: above.includes(target.id) },
        isMissing: isMissing(target, known.linked),
        writes: target.kind !== "task" && readOnlyOf(tool, known.tools) !== true,
      };
      rows.push(row);
      if (task && !row.loop) {
        walk(task.tools, row, [...above, task.taskId]);
      }
    }
  };
  walk(root.tools, undefined, [root.taskId]);
  return { rows, cut };
}
