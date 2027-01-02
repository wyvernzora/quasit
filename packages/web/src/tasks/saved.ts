import type { LiveSettings, SavedTask } from "@quasit/api/internal";

import { type Members, taskAt } from "../saved/members.js";
import type { Settings, Workflow } from "../settings/document.js";

import type { TaskEntry } from "./entries.js";

type Tasks = Members["tasks"];
type Link = SavedTask["tools"][number]["link"];
export type DraftMark = "In draft" | "Changed in draft";

/** What the links of a task lead to, by ID. */
export interface Linked {
  readonly tasks: Tasks;
  readonly connections: LiveSettings["connections"] | undefined;
}

/** The name that what a link leads to has now, which is none where that is gone. What is not read is as it was written. */
function nameNow({ spelling, target: { id = "", kind, tool = "" } }: Link, { tasks, connections }: Linked) {
  if (kind === "connection" && connections) {
    const connection = connections.find(({ connectionId }) => connectionId === id);
    return connection && connection.name + "/" + tool;
  }
  if (kind === "task") {
    return tasks.get(id)?.name;
  }
  return kind === "unresolved" ? undefined : spelling;
}

/** What a grant is shown as, which is as it was written where it leads nowhere. */
export const targetName = (link: Link, linked: Linked) => nameNow(link, linked) ?? link.spelling;

/**
 * A saved task as the list and the overview draw it. A grant that leads nowhere is none: another task may have the name
 * by now.
 */
export const entryOf = ({ name, driver, description, tools }: SavedTask, linked: Linked): TaskEntry => ({
  // Its path names no file any more, only the task.
  ...{ name, driver, description, path: name },
  tools: tools.flatMap(({ alias, link, with: pinned = {} }) => {
    const target = nameNow(link, linked);
    return target === undefined ? [] : [{ alias, target, pinned: Object.keys(pinned) }];
  }),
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
