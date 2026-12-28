import { ApiError, describe } from "../../api/client.js";
import type { Workflow } from "../../settings/document.js";
import type { SettingsStore } from "../../settings/use-document.js";
import { refusedText, unansweredText } from "../../workflows/actions.js";

import { refusedField } from "./refusal.js";
import { conflictOf, overStored, storedAs } from "./conflict.js";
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

/**
 * Save a form over `base`, or as a new workflow without one: refused in the browser for its name or JSON that does
 * not parse, not written when the workflow the form read changed or went in the settings held, else written over
 * the workflow held, a refusal of the server going under the field its path names, one of `keys`.
 */
export async function saveForm(
  settings: SettingsStore,
  form: WorkflowForm,
  fields: FormFields,
  base: Workflow | undefined,
  keys: readonly string[],
): Promise<SaveResult> {
  const { answer } = settings.state;
  if (answer === undefined || settings.state.busy !== undefined) {
    return { refused: "The settings are being read or written. Save again in a moment." };
  }
  const conflict = conflictOf(answer, form.base);
  if (conflict) {
    return { conflict };
  }
  const { workflow: edited, errors } = workflowOf(form, fields);
  const stored = answer.settings.workflows.find(each => each.id === form.base.id);
  const workflow = stored ? overStored(stored, edited) : identified(edited);
  const name = nameError(form.name);
  if (name !== undefined || Object.keys(errors).length) {
    return { errors: { ...(name && { name }), ...errors } };
  }
  const before = answer.settings.workflows.map(each => each.id);
  const index = base ? before.indexOf(base.id) : before.length;
  const outcome = await settings.write(saveBody(answer, workflow));
  if ("answer" in outcome) {
    const id = workflow.id ?? outcome.answer.settings.workflows.find(each => !before.includes(each.id))?.id ?? "";
    return { saved: workflow, id };
  }
  const { error } = outcome;
  if (!(error instanceof ApiError)) {
    // Unanswered: the store read the settings again, and that read says whether the write was stored.
    const { reread } = outcome;
    if (reread && "answer" in reread) {
      const id = storedAs(reread.answer, workflow);
      return { unanswered: id === undefined ? undefined : { saved: workflow, id } };
    }
    return { refused: unansweredText(reread) };
  }
  if (error.status === 409) {
    return { reread: answer.version };
  }
  if (error.code !== "invalid") {
    return { refused: describe(error) };
  }
  const key = refusedField(error.message, index, keys);
  return key === undefined
    ? { refused: refusedText(error.message) }
    : { errors: { [key]: refusedText(error.message) } };
}

/** Open `hash` once a write settles, unless the address has moved on from `sent`, the page that sent the write. */
export function goFrom(sent: string, hash: string) {
  if (location.hash === sent) {
    location.hash = hash;
  }
}
