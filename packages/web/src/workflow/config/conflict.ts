import type { SettingsAnswer, Workflow } from "../../settings/document.js";

import type { WorkflowDraft } from "./form.js";

/** Whether two JSON values are equal, whatever the order of their objects' keys. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }
  const left = Object.entries(a);
  const right = new Map(Object.entries(b));
  return left.length === right.size && left.every(([key, value]) => right.has(key) && sameJson(value, right.get(key)));
}

/**
 * The members of a workflow the Configuration form edits. Any other, such as `enabled`, which the page's switch writes
 * on every tab, belongs to the workflow as stored when the form is saved: it is neither compared nor written back.
 */
const formOwns: readonly string[] = ["name", "folder", "task", "trigger", "input"];

const owned = (workflow: object) =>
  Object.fromEntries(Object.entries(workflow).filter(([key]) => formOwns.includes(key)));

/**
 * What stops a form edited over `base` from being saved over the settings `answer`: what the form edits of the
 * workflow changed there since the form read it, or it is gone. A new workflow, or one stored as the form read it, has
 * nothing in its way.
 */
export function conflictOf(answer: SettingsAnswer, base: WorkflowDraft): "changed" | "gone" | undefined {
  if (base.id === undefined) {
    return undefined;
  }
  const stored = answer.settings.workflows.find(workflow => workflow.id === base.id);
  if (stored === undefined) {
    return "gone";
  }
  return sameJson(owned(stored), owned(base)) ? undefined : "changed";
}

/**
 * The ID of `written` when `answer` holds the workflow with that ID as the form edits it there. After a write the
 * server did not answer, it does exactly when the write was stored, or stored nothing the form edits. A workflow sent
 * without an ID, which the server would give one, cannot be told from another person's, so it is never found.
 */
export function storedAs(answer: SettingsAnswer, written: WorkflowDraft) {
  const { id } = written;
  if (id === undefined) {
    return undefined;
  }
  return answer.settings.workflows.find(each => each.id === id && sameJson(owned(each), owned(written)))?.id;
}

/** The `stored` workflow with what the form edits taken from `written`, in the stored order, the rest kept as stored. */
export function overStored(stored: Workflow, written: WorkflowDraft): WorkflowDraft {
  const merged = new Map<string, unknown>(Object.entries(stored));
  const values = new Map<string, unknown>(Object.entries(written));
  for (const key of formOwns) {
    if (values.has(key)) {
      merged.set(key, values.get(key));
    } else {
      merged.delete(key);
    }
  }
  return Object.fromEntries(merged) as unknown as WorkflowDraft;
}
