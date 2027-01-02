import type { ReviewView } from "@quasit/api/internal";

import { draft, live } from "../saved/members.js";
import { settings } from "../saved/settings.js";

/** What the IDs of a review are called. One that nothing read so far has is told by the ID itself. */
export interface Names {
  readonly task: (taskId: string) => string;
  /** With the task that owns it. */
  readonly case: (caseId: string) => string;
  /** Null is the task that is run to report a failure, which the settings start as well. */
  readonly automation: (automationId: string | null) => string;
  readonly connection: (connectionId: string) => string;
}

/**
 * The names by what the page has read, which it reads again after a rename, and by what came with the review for a task
 * that the page does not have.
 */
export function useNames(changes: Pick<ReviewView["changes"], "cases" | "names"> | undefined): Names {
  const sets = [draft.useSnapshot().value, live.useSnapshot().value];
  const { automations = [], connections = [] } = settings.useSnapshot().value ?? {};
  const cases = [
    ...(changes?.cases.map(({ before, after }) => after ?? before) ?? []),
    ...sets.flatMap(set => set?.cases ?? []),
  ];
  const told = new Map(changes?.names.map(({ taskId, name }) => [taskId, name]));
  const task = (id: string) =>
    sets.map(set => set?.tasks.get(id)?.name).find(name => name !== undefined) ?? told.get(id) ?? id;
  return {
    task,
    case: id => {
      const found = cases.find(one => one?.caseId === id);
      return found ? `${found.name} of ${task(found.taskId)}` : id;
    },
    automation: id =>
      id === null ? "The failure task" : (automations.find(({ automationId }) => automationId === id)?.name ?? id),
    connection: id => connections.find(({ connectionId }) => connectionId === id)?.name ?? id,
  };
}
