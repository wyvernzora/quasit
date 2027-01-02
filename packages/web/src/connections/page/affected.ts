import type { LiveSettings } from "@quasit/api/internal";

import { reachedFrom, usersOf } from "../../saved/links.js";
import type { Members } from "../../saved/members.js";

/**
 * The automations whose task or source a broken connection affects, in the order of the settings, each with whether it
 * is on: "csat-digest (on), weekly (off)", or `undefined` with none.
 */
export function affectedText(automations: LiveSettings["automations"], tasks: Members["tasks"], connectionId: string) {
  const users = new Set(usersOf(tasks, connectionId));
  const affected = automations
    .filter(({ taskId, producer }) =>
      [taskId, ...(producer.kind === "poll" ? [producer.taskId] : [])].some(id =>
        reachedFrom(tasks, id).some(task => users.has(task)),
      ),
    )
    .map(({ name, enabled }) => name + (enabled ? " (on)" : " (off)"));
  return affected.join(", ") || undefined;
}
