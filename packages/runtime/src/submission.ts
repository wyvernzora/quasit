import type { AssistantMessage, ToolCall } from "@earendil-works/pi-ai";

import { type compileSchema } from "./compile-schema.js";
import type { Budget } from "./budget.js";
import { feedback } from "./schema.js";

export const SUBMIT = "submit_response";
export const reminder =
  "Call submit_response alone with your final answer matching its schema. Text cannot complete this task.";

/**
 * Return feedback for the whole batch if a submission is invalid.
 * An undefined result allows normal dispatch, including batches without a submission.
 */
export function submissionError(
  batch: ToolCall[],
  stopReason: AssistantMessage["stopReason"],
  validate: ReturnType<typeof compileSchema> | undefined,
  budget: Budget,
) {
  if (!batch.some(call => call.name === SUBMIT)) return;
  const [call] = batch;
  if (!validate) return "submit_response is unavailable for this turn. Answer in text.";
  if (batch.length !== 1 || !call) {
    budget.correct("batch");
    return reminder;
  }
  const malformed = Boolean(call.argumentsError) || stopReason === "length";
  if (malformed || !validate(call.arguments)) {
    budget.correct("validation");
    return (malformed ? "Malformed arguments" : feedback(validate)) + " " + reminder;
  }
}
