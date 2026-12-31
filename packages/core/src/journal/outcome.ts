import { codes, QuasitError } from "../errors.js";
import type { JsonObject } from "../json.js";
import { copyTree } from "../snapshot-json.js";
import { reportedError, ToolError } from "../tools/error.js";

import type { CallOutcome, Failure } from "./port.js";

const maxMessage = 1024;

export const failureOf = (error: unknown) =>
  error instanceof QuasitError ? error : new QuasitError(codes.internal, "Call failed");

/** The code and the message of a failure, without a stack or a cause. */
export function describeFailure({ code, message }: QuasitError): Failure {
  return { error: code, message: message.slice(0, maxMessage).toWellFormed() };
}

/** How a call ends that failed so. */
export function failedOutcome(error: unknown): CallOutcome {
  const failure = describeFailure(failureOf(error));
  const errorText = reportedError(error);
  return {
    status: failure.error === codes.cancelled ? "cancelled" : "failed",
    ...failure,
    ...(errorText !== undefined && { errorText }),
  };
}

/** Run a call to its end. Its failure is data. */
export async function outcomeOf(run: () => Promise<JsonObject>): Promise<CallOutcome> {
  try {
    return { status: "succeeded", output: await run() };
  } catch (error) {
    return failedOutcome(error);
  }
}

/**
 * What the caller gets of a recorded outcome, in the first evaluation as in a repeated one. Its output was charged, so
 * its text is within a limit.
 */
export function deliver(outcome: CallOutcome): JsonObject {
  if (outcome.status === "succeeded") {
    return copyTree(outcome.output) as JsonObject;
  }
  const { error, message, errorText } = outcome;
  throw new QuasitError(error, message, errorText === undefined ? undefined : { cause: new ToolError(errorText) });
}
