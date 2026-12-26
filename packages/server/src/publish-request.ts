import { Refusal } from "./pull-answer.js";
import { isObject } from "./test-plan-request.js";
import type { CheckAnswer } from "./workspace-check.js";

/** The most bytes `POST /drafts/<name>/publish` reads: a version and a commit message. */
export const publishMaxBytes = 65536;

/**
 * What `POST /drafts/<name>/publish` takes: `{ version, message }` and nothing else, worded as `PUT /settings` words
 * it. Whether the catalog accepts `message` is checked later, with `messageRule`, in the publish's own order.
 */
export function publishRequest(body: unknown) {
  const refuse = (message: string) => new Refusal("invalid", message);
  if (!isObject(body)) throw refuse("Expected an object at /");
  if (Object.keys(body).some(key => key !== "version" && key !== "message")) throw refuse("Unknown field in /");
  const { version, message } = body;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0)
    throw refuse("Expected a nonnegative safe integer at /version");
  if (typeof message !== "string") throw refuse("Expected text at /message");
  return { version, message };
}

/** What a publish refused by the check answers: the check's answer without `types` or `commit`. */
export type CheckSummary = Pick<CheckAnswer, "ok" | "diagnostics" | "unreachable" | "unusable" | "unverified">;

/** A publish the check refused, with what the check found, and a reason that names a file but quotes no text. */
export class CheckRefusal extends Refusal {
  readonly check: CheckSummary;
  constructor({ ok, diagnostics, unreachable, unusable, unverified }: CheckAnswer) {
    const count = String(diagnostics.length) + (diagnostics.length === 1 ? " problem" : " problems");
    super("rejected", `The check found ${count}, the first in ${diagnostics[0]?.file ?? "the workspace"}`);
    this.check = { ok, diagnostics, unreachable, unusable, unverified };
  }
}
