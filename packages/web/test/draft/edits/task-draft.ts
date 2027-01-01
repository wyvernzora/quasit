import type { SavedDraft } from "../../../src/draft/edits/state.js";

/** A task's fields as they are edited: text as authored, whether or not it reads, and links by ID. */
export interface TaskFields {
  readonly description: string;
  readonly inputSchema: string;
  readonly calls: { readonly targetId: string; readonly name: string };
}

export const fields: TaskFields = {
  description: "A",
  inputSchema: "type: object\r\n",
  calls: { targetId: "t1", name: "invoices" },
};

/** What the server answers before anything is changed, but for `changes`. */
export const saved = (changes: Partial<SavedDraft<TaskFields>> = {}): SavedDraft<TaskFields> => ({
  installationId: "i1",
  restoreEpoch: "1",
  versionId: "d41",
  visibleSeq: "41",
  values: fields,
  ...changes,
});
