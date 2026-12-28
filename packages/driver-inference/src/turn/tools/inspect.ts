import type { AssistantMessage } from "@earendil-works/pi-ai";

import { assistantMessage } from "../messages.js";
import { submissionError } from "../submission.js";

import type { ToolState } from "./loadout.js";

// message_end is awaited before Pi prepares any call. Keep the original
// arguments, including parse failures, independently of Pi's coercive parser.
export function inspectMessage(state: ToolState, message: AssistantMessage) {
  const { budget, turn } = state;
  state.last = message;
  state.batch = message.content.filter(block => block.type === "toolCall");
  // A failed stream can contain partial calls that Pi will never dispatch.
  const interrupted = message.stopReason === "error" || message.stopReason === "aborted";
  const fits = budget.endMessage(JSON.stringify(message.content), interrupted ? 0 : state.batch.length);
  if (fits) {
    turn.invocation?.recordMessage?.(assistantMessage(message));
  }
  if (budget.failure || interrupted) {
    return;
  }
  // Pi checks for automatic compaction before session.prompt returns.
  if (state.batch.length === 0 && message.stopReason === "stop") {
    endWithoutCalls(state);
  }
  state.rejected = submissionError(state.batch, message.stopReason, state.validate, budget);
}

function endWithoutCalls({ validate, budget, finish }: ToolState) {
  if (validate) {
    budget.correct("missing");
  } else {
    finish();
  }
}
