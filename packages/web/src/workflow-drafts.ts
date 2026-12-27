import type { Workflow } from "./settings.js";
import { shortName } from "./task-sets.js";
import { type FormFields, formOf, type WorkflowDraft, type WorkflowForm } from "./workflow-form.js";
import { everyText, triggerWords, unitSeconds } from "./workflow-words.js";

/**
 * A workflow not saved yet: filed in `folder`, starting `task` named after it when one is given, else the first task
 * a workflow can start, on a daily schedule.
 */
export function newForm(
  { folder, task }: { readonly folder?: string; readonly task?: string },
  startable: readonly string[],
  pollable: readonly string[],
): WorkflowForm {
  return {
    name: task === undefined ? "" : shortName(task) + "-schedule",
    folder: folder ?? "",
    task: task ?? startable[0] ?? "",
    kind: "schedule",
    source: pollable[0] ?? "",
    every: "60",
    unit: "s",
    cron: "@daily",
    zone: "",
    settings: {},
    input: {},
  };
}

/** A copy of a workflow, not saved yet, named after it. */
export const duplicateForm = (workflow: Workflow, fields: FormFields): WorkflowForm => ({
  ...formOf(workflow, fields),
  name: workflow.name + "-copy",
});

/** What a saved workflow now does, as the toast after a save says it. */
function doesText(workflow: WorkflowDraft) {
  const words = triggerWords(workflow.trigger);
  return "text" in words ? words.text : "runs on the schedule " + words.cron + ", " + words.zone;
}

/** The toast after a save: what the workflow now does, and its folder unless it is unsorted. */
export const savedText = (workflow: WorkflowDraft) =>
  "Saved " +
  workflow.name +
  ". It now " +
  doesText(workflow) +
  (workflow.folder === undefined ? "" : ", in folder " + workflow.folder) +
  ". Applied at once; nothing to publish.";

/** The toast after a new workflow is created. */
export const createdText = (name: string) => "Created " + name + ". It is on. Nothing to publish.";

/** What the browser refuses of a name: none, or one with white space at either end. */
export function nameError(name: string) {
  if (name === "") return "Give the workflow a name.";
  return name.trim() === name ? undefined : "A name can't start or end with a space.";
}

/** The sentence under the Trigger fieldset. */
export function triggerHelp(form: WorkflowForm) {
  const task = shortName(form.task);
  if (form.kind === "schedule") return "Starts " + task + " at the times the expression names.";
  const every = form.every === "" ? "" : " every " + everyText(Number(form.every) * unitSeconds(form.unit));
  return "Polls " + shortName(form.source) + every + " and starts " + task + " each time it returns items.";
}
