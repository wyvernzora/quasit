import { type CheckAnswer, isCheck } from "../check/answer.js";
import { ClientError, isObject } from "../server/request.js";

/**
 * What each refusal of a draft's write or publish means, and what to do about it, by its status and code, or by the
 * request's method first where the two routes refuse for different reasons.
 */
const meanings: Record<string, string> = {
  "409 stale":
    "the server deployed another commit after the draft was written, so fetch it, move the checkout onto it, then try again",
  "409 behind": "commits reached the branch that no pull has deployed, so pull on the server first",
  "409 conflict": "another writer changed the draft meanwhile, so try again",
  "404 not_found": "another writer removed the draft meanwhile, so try again",
  "403 publish_off": "start it with --publish to publish a checkout's changes",
  "503 closed": "the server is shutting down, so try again once it runs",
  "PUT 413 limit":
    "the changes are more than the server reads, or it already keeps 64 drafts, so delete a draft it no longer needs or send less",
  "POST 413 limit":
    "the message is more than the server reads, or the server's check of the changes ran out of memory, which its log shows as check stopped",
  "503 unavailable": "the server could not read or write its store or its branch, so read its log, then try again",
};

/** A publish the server's check refused, with the check's answer, which the command prints as `check` prints one. */
export class RejectedCheck extends ClientError {
  constructor(readonly check: Omit<CheckAnswer, "types">) {
    super("The server answered 422 rejected: the checkout's changes do not pass the server's check");
  }
}

/**
 * `error` as the line that explains a refusal of a `method` request to a draft's routes, or as it is for any other
 * failure.
 */
export function explained(error: unknown, method: string): unknown {
  if (!(error instanceof ClientError) || !error.refusal) {
    return error;
  }
  const { status, answer } = error.refusal;
  const code = isObject(answer) && typeof answer.code === "string" ? answer.code : "";
  const statusAndCode = `${String(status)} ${code}`;
  return (
    rejectedPublish(statusAndCode, answer) ??
    staleFiles(statusAndCode, answer) ??
    explainedMeaning(error, method, statusAndCode)
  );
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

function staleFiles(statusAndCode: string, answer: unknown) {
  const paths = isObject(answer) && Array.isArray(answer.paths) ? answer.paths : [];
  if (statusAndCode !== "409 stale" || !paths.length || !paths.every(path => typeof path === "string")) {
    return undefined;
  }
  // Quoted as JSON, as the server's other text is, so a control character in a path reaches no terminal.
  const quoted = paths.map(path => JSON.stringify(path)).join(", ");
  const files = "these files changed in the commit the server deployed meanwhile: " + quoted;
  return new ClientError(
    `The server answered ${statusAndCode}: ${files}; fetch it, move the checkout onto it, then try again`,
  );
}

function explainedMeaning(error: ClientError, method: string, statusAndCode: string) {
  const meaning = meanings[`${method} ${statusAndCode}`] ?? meanings[statusAndCode];
  return meaning === undefined ? error : new ClientError(`The server answered ${statusAndCode}: ${meaning}`);
}
