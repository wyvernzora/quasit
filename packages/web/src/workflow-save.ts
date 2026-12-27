import { ApiError, describe } from "./api.js";
import { refusedField } from "./refusal.js";
import type { Workflow } from "./settings.js";
import type { SettingsStore } from "./use-settings.js";
import { refusedText } from "./workflow-actions.js";
import { conflictOf, overStored } from "./workflow-conflict.js";
import { nameError } from "./workflow-drafts.js";
import { type FormFields, saveBody, type WorkflowDraft, type WorkflowForm, workflowOf } from "./workflow-form.js";

/**
 * What came of a save: errors under fields, a refusal no field holds, the workflow stored with its ID, the workflow
 * changed or gone in the settings held, or a write refused `409` over the version it names, which the store reads
 * again.
 */
export type SaveResult =
  | { readonly errors: Readonly<Record<string, string>> }
  | { readonly refused: string }
  | { readonly saved: WorkflowDraft; readonly id: string }
  | { readonly conflict: "changed" | "gone" }
  | { readonly reread: number };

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
  if (answer === undefined || settings.state.busy !== undefined)
    return { refused: "The settings are being read or written. Save again in a moment." };
  const conflict = conflictOf(answer, form.base);
  if (conflict) return { conflict };
  const { workflow: edited, errors } = workflowOf(form, fields);
  const stored = answer.settings.workflows.find(each => each.id === form.base.id);
  const workflow = stored ? overStored(stored, edited) : edited;
  const name = nameError(form.name);
  if (name !== undefined || Object.keys(errors).length) return { errors: { ...(name && { name }), ...errors } };
  const before = answer.settings.workflows.map(each => each.id);
  const index = base ? before.indexOf(base.id) : before.length;
  const outcome = await settings.write(saveBody(answer, workflow));
  if ("answer" in outcome) {
    const id = base?.id ?? outcome.answer.settings.workflows.find(each => !before.includes(each.id))?.id ?? "";
    return { saved: workflow, id };
  }
  const { error } = outcome;
  if (!(error instanceof ApiError)) return { refused: describe(error) };
  if (error.status === 409) return { reread: answer.version };
  if (error.code !== "invalid") return { refused: describe(error) };
  const key = refusedField(error.message, index, keys);
  return key === undefined
    ? { refused: refusedText(error.message) }
    : { errors: { [key]: refusedText(error.message) } };
}

/** Open `hash` once a write settles, unless the address has moved on from `sent`, the page that sent the write. */
export function goFrom(sent: string, hash: string) {
  if (location.hash === sent) location.hash = hash;
}
