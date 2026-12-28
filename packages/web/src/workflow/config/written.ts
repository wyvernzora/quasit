import type { Stored } from "../../schema-form/values.js";
import type { Trigger } from "../../settings/document.js";

import type { WorkflowDraft, WorkflowForm } from "./form.js";

interface WorkflowEdits {
  readonly form: WorkflowForm;
  readonly shown: WorkflowForm;
  readonly trigger: Trigger;
  readonly input: Stored;
}

/** The base with the form's name, task, folder, trigger and input written over it, each where it was stored. */
export function editedWorkflow({ form, shown, trigger, input }: WorkflowEdits) {
  const workflow = new Map<string, unknown>(Object.entries(form.base));
  if (form.name !== shown.name) {
    workflow.set("name", form.name);
  }
  workflow.set("task", form.task);
  if (form.folder === "") {
    workflow.delete("folder");
  } else if (form.folder !== shown.folder) {
    workflow.set("folder", form.folder);
  }
  workflow.set("trigger", trigger);
  if (input === undefined) {
    workflow.delete("input");
  } else {
    workflow.set("input", input);
  }
  return Object.fromEntries(workflow) as unknown as WorkflowDraft;
}
