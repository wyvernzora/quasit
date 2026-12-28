import { objectName } from "../drafts/request.js";
import { Refusal } from "../pull/answer.js";
import { isObject } from "../request/test-plan.js";
import type { CheckAnswer } from "../check/workspace.js";

/** The most bytes `POST /drafts/<name>/publish` reads: a version and a commit message. */
export const publishMaxBytes = 65536;

/**
 * What `POST /drafts/<name>/publish` takes: `{ version, message }`, an optional `base`, a full object name, and nothing
 * else, worded as `PUT /settings` words it. Whether the catalog accepts `message`, and whether `base` is the deployed
 * commit, is checked later, in the publish's own order.
 */
export function publishRequest(body: unknown) {
  const refuse = (message: string) => new Refusal("invalid", message);
  if (!isObject(body)) throw refuse("Expected an object at /");
  if (Object.keys(body).some(key => key !== "version" && key !== "message" && key !== "base"))
    throw refuse("Unknown field in /");
  const { version, message, base } = body;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0)
    throw refuse("Expected a nonnegative safe integer at /version");
  if (typeof message !== "string") throw refuse("Expected text at /message");
  if (base !== undefined && (typeof base !== "string" || !objectName.test(base)))
    throw refuse("Expected a full object name at /base");
  return { version, message, ...(base !== undefined && { base }) };
}

/** What a publish refused by the check answers: the check's answer without `types` or `commit`. */
export type CheckSummary = Omit<CheckAnswer, "types" | "commit">;

/** A publish the check refused, with what the check found, and a reason that names a file but quotes no text. */
export class CheckRefusal extends Refusal {
  readonly check: CheckSummary;
  constructor({ ok, diagnostics, unreachable, unusable, unverified, references, unreferenced }: CheckAnswer) {
    const count = String(diagnostics.length) + (diagnostics.length === 1 ? " problem" : " problems");
    super("rejected", `The check found ${count}, the first in ${diagnostics[0]?.file ?? "the workspace"}`);
    this.check = { ok, diagnostics, unreachable, unusable, unverified, references, unreferenced };
  }
}
