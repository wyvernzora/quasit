import type { LiveSettings, SavedTarget, SavedTask } from "@quasit/api/internal";

import { type Members, taskAt } from "../saved/members.js";
import type { Settings, Workflow } from "../settings/document.js";

import type { TaskEntry } from "./entries.js";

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

const isRead = ({ kind }: SavedTarget, { connections }: Linked) => kind === "task" || connections !== undefined;

/** A saved task as the list and the overview draw it. A grant that leads nowhere is none. */
export const entryOf = ({ name, driver, description, tools }: SavedTask, linked: Linked): TaskEntry => ({
  // Its path names no file any more, only the task.
  ...{ name, driver, description, path: name },
  tools: tools
    .filter(({ target }) => !isRead(target, linked) || nameNow(target, linked) !== undefined)
    .map(({ alias, target, with: pinned = {} }) => ({
      ...{ alias, target: targetName(target, linked), pinned: Object.keys(pinned) },
    })),
});

/** The name of a task that something live uses, or its ID where another task of the draft has that name by now. */
export function usedName(taskId: string, draft: Members | undefined, live: Members | undefined) {
  const name = taskAt(taskId, draft, live)?.name ?? taskId;
  const named = taskAt(name, draft);
  return named === undefined || named.taskId === taskId ? name : taskId;
}

function triggerOf({ producer }: LiveSettings["workflows"][number], nameOf: (taskId: string) => string) {
  if (producer.kind === "schedule") {
    return { source: "schedule", with: { cron: producer.cron, timezone: producer.timezone } };
  }
  return { source: nameOf(producer.taskId), every: producer.everyMs / 1_000 };
}

/** The live settings as far as the tasks' screens show them, each task by the name that `nameOf` gives it. */
export function settingsOf({ workflows, server }: LiveSettings, nameOf: (taskId: string) => string): Settings {
  const { failureTaskId } = server;
  return {
    connections: {},
    server: { ...(failureTaskId !== null && { onFailure: nameOf(failureTaskId) }) },
    workflows: workflows.map((workflow): Workflow => ({
      ...{ id: workflow.workflowId, name: workflow.name, enabled: workflow.enabled, input: workflow.input },
      ...{ task: nameOf(workflow.taskId), trigger: triggerOf(workflow, nameOf) },
    })),
  };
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

/** The marks of the tasks that are not as they are live, by name; none at all while every task is. */
export function draftMarks(draft: Tasks, live: Tasks | undefined) {
  const marks = [...draft.values()].flatMap((task): [string, DraftMark][] => {
    const mark = markOf(task, live);
    return mark === undefined ? [] : [[task.name, mark]];
  });
  return marks.length > 0 ? new Map(marks) : undefined;
}
