import type { Workflow } from "../../settings/document.js";
import type { SettingsStore } from "../../settings/use-document.js";

import { failedResult } from "./failed-write.js";
import { conflictOf, overStored } from "./conflict.js";
import { nameError } from "./drafts.js";
import { type FormFields, saveBody, type WorkflowDraft, type WorkflowForm, workflowOf } from "./form.js";

/**
 * What came of a save: errors under fields, a refusal no field holds, the workflow stored with its ID, the workflow
 * changed or gone in the settings held, a write refused `409` over the version it names, which the store reads
 * again, or a write the server did not answer, with the workflow and its ID when the settings read after it hold it.
 */
export type SaveResult =
  | { readonly errors: Readonly<Record<string, string>> }
  | { readonly refused: string }
  | { readonly saved: WorkflowDraft; readonly id: string }
  | { readonly conflict: "changed" | "gone" }
  | { readonly reread: number }
  | { readonly unanswered: { readonly saved: WorkflowDraft; readonly id: string } | undefined };

/**
 * A new workflow with an ID of its own, a lower-case UUID the server keeps, so that the settings read after a write
 * it did not answer say whether it was stored. A page served over plain HTTP from another machine has no
 * `randomUUID`, so there the workflow goes without one and the server gives it its ID.
 */
const identified = (workflow: WorkflowDraft): WorkflowDraft =>
  "randomUUID" in crypto ? { id: crypto.randomUUID(), ...workflow } : workflow;

/** What a save sends: the form, its fields, the workflow it edits, none for a new one, and the keys of its fields. */
export interface SaveRequest {
  readonly form: WorkflowForm;
  readonly fields: FormFields;
  readonly base: Workflow | undefined;
  readonly keys: readonly string[];
}

/**
 * Save a form over `base`, or as a new workflow without one: refused in the browser for its name or JSON that does
 * not parse, not written when the workflow the form read changed or went in the settings held, else written over
 * the workflow held, a refusal of the server going under the field its path names, one of `keys`.
 */
export async function saveForm(
  settings: SettingsStore,
  { form, fields, base, keys }: SaveRequest,
): Promise<SaveResult> {
  const prepared = preparedWrite(settings, { form, fields, base });
  if ("result" in prepared) {
    return prepared.result;
  }
  const { answer, workflow, before, index } = prepared;
  const outcome = await settings.write(saveBody(answer, workflow));
  if ("answer" in outcome) {
    const id = workflow.id ?? outcome.answer.settings.workflows.find(each => !before.includes(each.id))?.id ?? "";
    return { saved: workflow, id };
  }
  return failedResult(outcome, { answer, workflow, index, keys });
}

/** What is written, with the IDs held before it and where it stands among them, or why nothing is. */
function preparedWrite(settings: SettingsStore, { form, fields, base }: Omit<SaveRequest, "keys">) {
  const { answer } = settings.state;
  if (answer === undefined || settings.state.busy !== undefined) {
    return { result: { refused: "The settings are being read or written. Save again in a moment." } };
  }
  const conflict = conflictOf(answer, form.base);
  if (conflict) {
    return { result: { conflict } };
  }
  const { workflow: edited, errors } = workflowOf(form, fields);
  const stored = answer.settings.workflows.find(each => each.id === form.base.id);
  const workflow = stored ? overStored(stored, edited) : identified(edited);
  const name = nameError(form.name);
  if (name !== undefined || Object.keys(errors).length) {
    return { result: { errors: { ...(name && { name }), ...errors } } };
  }
  const before = answer.settings.workflows.map(each => each.id);
  const index = base ? before.indexOf(base.id) : before.length;
  return { answer, workflow, before, index };
}

/** Open `hash` once a write settles, unless the address has moved on from `sent`, the page that sent the write. */
export function goFrom(sent: string, hash: string) {
  if (location.hash === sent) {
    location.hash = hash;
  }
}
