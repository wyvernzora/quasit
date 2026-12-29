import type { CheckAnswer } from "@quasit/api";

import { isCheck } from "../check/answer.js";
import { ClientError, isObject } from "../server/request.js";

/** What each refusal of a push means, and what to do about it, by its status and code. */
const meanings: Record<string, string> = {
  "409 stale":
    "the server deployed another commit after the changes were computed, so fetch it, move the checkout onto it, then try again",
  "409 behind": "commits reached the branch that no pull has deployed, so pull on the server first",
  "409 draft_dirty":
    "the server's draft has changes that are not published, so nothing was published: publish or revert them on the server first, then try again",
  "409 workspace_busy": "a publish or a pull is under way on the server, so try again once it ends",
  "403 publish_off": "start it with --publish to publish a checkout's changes",
  "503 closed": "the server is shutting down, so try again once it runs",
  "413 limit":
    "the changes or the message are more than the server reads, or the server's check of the changes ran out of memory, which its log shows as check stopped",
  "503 unavailable": "the server could not read or write its store or its branch, so read its log, then try again",
};

/** A publish the server's check refused, with the check's answer, which the command prints as `check` prints one. */
export class RejectedCheck extends ClientError {
  constructor(readonly check: Omit<CheckAnswer, "types">) {
    super("The server answered 422 rejected: the checkout's changes do not pass the server's check");
  }
}

/** `error` as the line that explains a refusal of a push, or as it is for any other failure. */
export function explained(error: unknown): unknown {
  if (!(error instanceof ClientError) || !error.refusal) {
    return error;
  }
  const { status, answer } = error.refusal;
  const code = isObject(answer) && typeof answer.code === "string" ? answer.code : "";
  const statusAndCode = `${String(status)} ${code}`;
  return rejectedPublish(statusAndCode, answer) ?? explainedMeaning(error, statusAndCode);
}

function rejectedPublish(statusAndCode: string, answer: unknown) {
  if (statusAndCode !== "422 rejected" || !isObject(answer)) {
    return undefined;
  }
  if (isCheck(answer.check)) {
    return new RejectedCheck(answer.check);
  }
  if (typeof answer.message === "string") {
    return new ClientError("The server answered 422 rejected: " + JSON.stringify(answer.message));
  }
  return undefined;
}

function explainedMeaning(error: ClientError, statusAndCode: string) {
  const meaning = meanings[statusAndCode];
  return meaning === undefined ? error : new ClientError(`The server answered ${statusAndCode}: ${meaning}`);
}
