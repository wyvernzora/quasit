import { pathOrder, shortName } from "../tasks/sets.js";
import type { TaskRow } from "../tasks/entries.js";
import type { LiveWorkflow } from "../workflows/live/entries.js";

/** The workflows that start a task, by their names. One whose trigger only polls it does not start it. */
export const workflowsOf = (taskId: string, workflows: readonly LiveWorkflow[]): readonly LiveWorkflow[] =>
  workflows.filter(workflow => workflow.taskId === taskId).toSorted((a, b) => pathOrder(a.name, b.name));

/**
 * What the tab says when no workflow starts the task: every other use of it, as its overview counts them, the tasks
 * that call it by short name, the workflows that poll it and the failure settings that tell it, or that nothing does.
 */
export function noWorkflowNote(
  name: string,
  { callers, pollers, told }: Pick<TaskRow, "callers" | "pollers" | "told">,
) {
  const uses = [
    callers.length > 0 && "It is called by " + callers.map(shortName).join(", ") + ".",
    pollers.length > 0 && "It is polled by " + pollers.map(({ workflow }) => workflow.name).join(", ") + ".",
    told && "It is told about failures.",
  ].filter(use => use !== false);
  return { title: "No workflow starts " + shortName(name), text: uses.join(" ") || "Nothing uses it yet." };
}
