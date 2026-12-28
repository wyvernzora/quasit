import { ApiError, unanswered } from "../api/client.js";

import type { SettingsAnswer } from "./document.js";

/**
 * What the settings store holds: the document last read and what came of the last request. `busy` is set while a read
 * or a write is in flight, which starts no read, so the store has one request at a time.
 */
export interface WorkflowsState {
  readonly answer?: SettingsAnswer | undefined;
  readonly busy?: "reading" | "writing";
  /** Why the document could not be read. */
  readonly error?: string;
}

/** Whether a read may start: not while a request is in flight, whose answer is the fresh document. */
export const mayRead = (state: WorkflowsState) => state.busy === undefined;

/** The state while the document is read; while a request is in flight, the state as it is. */
export const reading = (state: WorkflowsState): WorkflowsState =>
  mayRead(state) ? { answer: state.answer, busy: "reading" } : state;

/** What a read of the document came to: the document, or why it could not be read. */
export type ReadOutcome = { readonly answer: SettingsAnswer } | { readonly error: string };

/** The state once a read settles: its document, or its failure beside the document read before. */
export const read = (state: WorkflowsState, outcome: ReadOutcome): WorkflowsState =>
  "answer" in outcome ? { answer: outcome.answer } : { answer: state.answer, error: outcome.error };

/** The state while a document is written. */
export const writing = (state: WorkflowsState): WorkflowsState => ({ answer: state.answer, busy: "writing" });

/**
 * What a write came to: the document stored, or its failure, with the read after it when the server answered `409` or
 * did not answer.
 */
export type WriteOutcome =
  { readonly answer: SettingsAnswer } | { readonly error: unknown; readonly reread?: ReadOutcome };

/**
 * Whether a settled write asks for the document to be read again: the server answered `409 conflict`, or did not
 * answer, so that whether the write was stored is known only from what the server holds now.
 */
export const rereads = (outcome: WriteOutcome) =>
  "error" in outcome &&
  (unanswered(outcome.error) || (outcome.error instanceof ApiError && outcome.error.status === 409));
