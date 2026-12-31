import type { SavedDraft } from "../../../src/draft/edits/state.js";
import type { TaskLink } from "../../../src/task/fields/link.js";

/** A task's fields as they are edited: text as authored, whether or not it reads, and links by ID. */
export interface TaskFields {
  readonly description: string;
  readonly inputSchema: string;
  readonly calls: TaskLink;
}

export const fields: TaskFields = {
  description: "A",
  inputSchema: "type: object\r\n",
  calls: { intent: "retained", targetId: "t1", name: "invoices" },
};

/** What the server answers before anything is changed, but for `changes`. */
export const saved = (changes: Partial<SavedDraft<TaskFields>> = {}): SavedDraft<TaskFields> => ({
  installationId: "i1",
  restoreEpoch: "1",
  draftId: "d41",
  liveId: "a40",
  visibleSeq: "41",
  values: fields,
  ...changes,
});
