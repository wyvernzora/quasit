import type { LiveSettings, SavedTarget, SavedTask } from "@quasit/api/internal";

import type { Members } from "../saved/members.js";

type Tasks = Members["tasks"];
export type DraftMark = "In draft" | "Changed in draft";

/** What the links of a task lead to, by ID. */
export interface Linked {
  readonly tasks: Tasks;
  /** Each of these is missing until the settings are read. */
  readonly connections: LiveSettings["connections"] | undefined;
  readonly builtins: LiveSettings["builtins"] | undefined;
}

/** The name that what a link leads to has now, or none where that is gone or not read. */
function nameNow(target: SavedTarget, { tasks, connections, builtins }: Linked) {
  if (target.kind === "connection") {
    const connection = connections?.find(({ connectionId }) => connectionId === target.id);
    return connection && connection.name + "/" + target.tool;
  }
  return target.kind === "task" ? tasks.get(target.id)?.name : builtins?.find(({ id }) => id === target.id)?.name;
}

/** What a grant is shown as. Nothing tells the name of what is gone, so that is told by its kind and its ID. */
export function targetName(target: SavedTarget, linked: Linked) {
  const kind = target.kind === "connection" ? target.tool + " of connection" : target.kind.replace("builtin", "tool");
  return nameNow(target, linked) ?? kind + " " + target.id;
}

/** What the draft makes of something of which it has one version, and live another one or none. */
export function versionMark(versionId: string, live: string | undefined): DraftMark | undefined {
  if (versionId === live) {
    return undefined;
  }
  return live === undefined ? "In draft" : "Changed in draft";
}

/** What the draft makes of a task, which nothing tells while what is live is not read. */
export const markOf = (task: SavedTask, live: Tasks | undefined) =>
  live && versionMark(task.versionId, live.get(task.taskId)?.versionId);

/** The marks of the tasks that are not as they are live, by ID; none at all while every task is. */
export function draftMarks(draft: Tasks, live: Tasks | undefined) {
  const marks = [...draft.values()].flatMap((task): [string, DraftMark][] => {
    const mark = markOf(task, live);
    return mark === undefined ? [] : [[task.taskId, mark]];
  });
  return marks.length > 0 ? new Map(marks) : undefined;
}
