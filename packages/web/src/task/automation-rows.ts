import { byName, shortName } from "../tasks/sets.js";
import type { TaskRow } from "../tasks/entries.js";
import type { LiveAutomation } from "../automations/live/entries.js";

/** The automations that start a task, by their names. One whose trigger only polls it does not start it. */
export const automationsOf = (taskId: string, automations: readonly LiveAutomation[]): readonly LiveAutomation[] =>
  automations.filter(automation => automation.taskId === taskId).toSorted((a, b) => byName(a.name, b.name));

const namesOf = (users: readonly { readonly name: string }[]) => users.map(({ name }) => name).join(", ");

/**
 * What the tab says when no automation starts the task: every other use of it, as its overview counts them, the tasks
 * that call it, the automations that poll it and the failure settings that tell it, or that nothing does.
 */
export function noAutomationNote(
  name: string,
  { callers, pollers, told }: Pick<TaskRow, "callers" | "pollers" | "told">,
) {
  const uses = [
    callers.length > 0 && "It is called by " + namesOf(callers) + ".",
    pollers.length > 0 && "It is polled by " + namesOf(pollers) + ".",
    told && "It is told about failures.",
  ].filter(use => use !== false);
  return { title: "No automation starts " + shortName(name), text: uses.join(" ") || "Nothing uses it yet." };
}
