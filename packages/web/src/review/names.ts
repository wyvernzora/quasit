import type { ReviewView } from "@quasit/api/internal";

import { draft, live } from "../saved/members.js";
import { settings } from "../saved/settings.js";

/** What the IDs of a review are called. One that nothing read so far has is told by the ID itself. */
export interface Names {
  readonly task: (taskId: string) => string;
  /** With the task that owns it. */
  readonly case: (caseId: string) => string;
  /** Null is the task that is run to report a failure, which the settings start as well. */
  readonly workflow: (workflowId: string | null) => string;
  readonly connection: (connectionId: string) => string;
}

/** The names by what changes, which has the first say, and by what the page has read. */
export function useNames(changes: Pick<ReviewView["changes"], "tasks" | "cases"> | undefined): Names {
  const sets = [draft.useSnapshot().value, live.useSnapshot().value];
  const { workflows = [], connections = [] } = settings.useSnapshot().value ?? {};
  const changed = new Map(changes?.tasks.map(({ taskId, before, after }) => [taskId, (after ?? before)?.name]));
  const cases = [
    ...(changes?.cases.map(({ before, after }) => after ?? before) ?? []),
    ...sets.flatMap(set => set?.cases ?? []),
  ];
  const task = (id: string) =>
    changed.get(id) ?? sets.map(set => set?.tasks.get(id)?.name).find(name => name !== undefined) ?? id;
  return {
    task,
    case: id => {
      const found = cases.find(one => one?.caseId === id);
      return found ? `${found.name} of ${task(found.taskId)}` : id;
    },
    workflow: id =>
      id === null ? "The failure task" : (workflows.find(({ workflowId }) => workflowId === id)?.name ?? id),
    connection: id => connections.find(({ connectionId }) => connectionId === id)?.name ?? id,
  };
}
