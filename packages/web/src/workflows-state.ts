import { ApiError, describe } from "./api.js";
import type { SettingsAnswer } from "./settings.js";

/**
 * What the workflows view holds: the document last read and what came of the last request. `busy` is set while a read
 * or a write is in flight, which disables every switch and starts no read, so the view has one request at a time.
 */
export interface WorkflowsState {
  readonly answer?: SettingsAnswer | undefined;
  readonly busy?: "reading" | "writing";
  /** Why the document could not be read. */
  readonly error?: string;
  /** One line about the last switch that the server did not apply because the document had changed. */
  readonly notice?: string;
  /** The workflow whose switch the server refused, with its message. */
  readonly refused?: { readonly id: string; readonly message: string };
}

const changed = "The settings changed elsewhere, so the switch was not applied";
/** What a switch that a changed document stopped says while the document is read again, and once it was or was not. */
export const rereadingNotice = changed + ". Reading them again.";
export const changedNotice = changed + ". This is what they are now.";
export const unreadNotice = changed + ", and they could not be read again.";

/** Whether a read may start: not while a request is in flight, whose answer is the fresh document. */
export const mayRead = (state: WorkflowsState) => state.busy === undefined;

/**
 * The state while the document is read on opening or at the operator's request, which drops what the last switch
 * said; while a request is in flight, the state as it is.
 */
export const reading = (state: WorkflowsState): WorkflowsState =>
  mayRead(state) ? { answer: state.answer, busy: "reading" } : state;

/**
 * The state once a read settles: its document, or its failure beside the document read before. After a switch that a
 * changed document stopped, the notice says the document shown is current only when the read brought it.
 */
export function read(state: WorkflowsState, outcome: { answer: SettingsAnswer } | { error: string }): WorkflowsState {
  if ("answer" in outcome)
    return { answer: outcome.answer, ...(state.notice !== undefined && { notice: changedNotice }) };
  return { answer: state.answer, error: outcome.error, ...(state.notice !== undefined && { notice: unreadNotice }) };
}

/** The state while a switch is written, which only a state that may read may start. */
export const writing = (state: WorkflowsState): WorkflowsState => ({ answer: state.answer, busy: "writing" });

/**
 * The state once the write of workflow `id`'s switch settles. Stored, the view shows the answer's document. A
 * `409 conflict` keeps the document until it is read again, which the caller does once, and says so. Any other
 * refusal keeps the document read, so the switch shows what the server holds, and the row shows the message.
 */
export function written(state: WorkflowsState, id: string, outcome: WriteOutcome): WorkflowsState {
  if ("answer" in outcome) return { answer: outcome.answer };
  if (rereads(outcome)) return { answer: state.answer, busy: "reading", notice: rereadingNotice };
  return { answer: state.answer, refused: { id, message: describe(outcome.error) } };
}

export type WriteOutcome = { readonly answer: SettingsAnswer } | { readonly error: unknown };

/** Whether a settled write asks for the document to be read again: the server answered `409 conflict`. */
export const rereads = (outcome: WriteOutcome) =>
  "error" in outcome && outcome.error instanceof ApiError && outcome.error.status === 409;
