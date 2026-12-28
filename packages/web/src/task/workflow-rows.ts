import { type SettingsAnswer, workflowProblem } from "../settings/document.js";
import { shortName } from "../tasks/sets.js";
import type { TaskRow } from "../tasks/entries.js";
import type { WorkflowRow } from "../workflows/table.js";

/**
 * The workflows table's rows for a task's Workflows tab: the workflows whose task it is, in the document's order, each
 * with the server's problem with it, or `undefined` until the settings are read. A workflow whose trigger only polls
 * the task does not start it, so it is not one of them.
 */
export function taskWorkflowRows(answer: SettingsAnswer | undefined, name: string): WorkflowRow[] | undefined {
  if (answer === undefined) {
    return undefined;
  }
  return answer.settings.workflows.flatMap((workflow, index) =>
    workflow.task === name ? [{ workflow, problem: workflowProblem(answer.problems, index) }] : [],
  );
}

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
