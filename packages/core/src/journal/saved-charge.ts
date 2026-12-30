import { codes } from "../errors.js";
import type { JsonObject } from "../json.js";
import { snapshotJson } from "../snapshot-json.js";

import type { CallResult } from "./port.js";

/** What an answer costs the task that called. */
export interface AnswerCharge {
  /** What was taken for it in this evaluation. */
  readonly chargedBytes: () => number;
  /** Take these bytes from every account that the answer is charged to, and answer whether all had them. */
  readonly debit: (bytes: number) => boolean;
}

/**
 * Charge a saved result as the answer it stands for was. Answers whether it can be the result of this call: its bytes
 * are those of the output or the text it holds, and what was charged found room exactly if it did not end at a limit.
 * Any other cause of its outcome cannot be seen in it, so that is trusted as it was saved.
 */
export function chargeSaved(result: CallResult, answer: AnswerCharge | undefined) {
  const { chargedBytes } = result;
  if (!Number.isSafeInteger(chargedBytes) || chargedBytes < 0 || !isCostOf(result)) {
    return false;
  }
  if (chargedBytes === 0 || !answer) {
    return true;
  }
  const isOverLimit = result.status !== "succeeded" && result.error === codes.limit;
  return answer.debit(chargedBytes) === !isOverLimit;
}

/** Whether it was charged what it holds. A failure without a text holds nothing of what was charged. */
function isCostOf(result: CallResult) {
  if (result.status === "succeeded") {
    return result.chargedBytes === bytesOf(result.output);
  }
  return result.errorText === undefined || result.chargedBytes === Buffer.byteLength(result.errorText);
}

/** Counted without writing out an object that is in many places. */
function bytesOf(output: JsonObject) {
  try {
    return snapshotJson(output).bytes;
  } catch {
    return undefined;
  }
}
