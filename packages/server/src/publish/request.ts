import { parseOverlay } from "@quasit/catalog";
import { codes, type JsonObject, QuasitError } from "@quasit/core";

import { objectName } from "../drafts/request.js";
import { Refusal } from "../pull/answer.js";
import { isObject } from "../request/test-plan.js";
import { taskFormats } from "../server/drivers.js";
import type { CheckAnswer } from "../check/workspace.js";

/**
 * What a publish asks for: the draft at `version`, or, for a push, the files of `overlay` over a clean draft, with
 * `message` and the `base` the publish must land on, which a push always names.
 */
export type PublishAsk =
  | { readonly version: number; readonly message: string; readonly base?: string; readonly overlay?: undefined }
  | { readonly overlay: JsonObject; readonly message: string; readonly base: string; readonly version?: undefined };

const fields = new Set(["version", "overlay", "message", "base"]);

const refuse = (message: string) => new Refusal("invalid", message);

/**
 * What `POST /draft/publish` takes: `{ version, message }` and an optional `base`, a full object name, to publish the
 * draft, or `{ overlay, message, base }` to push files, and nothing else, worded as `PUT /settings` words it. A pushed
 * overlay is validated as a draft write validates one. Whether the catalog accepts `message`, and whether `base` is the
 * deployed commit, is checked later, in the publish's own order.
 */
export function publishRequest(body: unknown): PublishAsk {
  if (!isObject(body)) {
    throw refuse("Expected an object at /");
  }
  if (Object.keys(body).some(key => !fields.has(key))) {
    throw refuse("Unknown field in /");
  }
  const { version, overlay, message, base } = body;
  if (typeof message !== "string") {
    throw refuse("Expected text at /message");
  }
  if (base !== undefined && (typeof base !== "string" || !objectName.test(base))) {
    throw refuse("Expected a full object name at /base");
  }
  return overlay !== undefined
    ? pushRequest({ overlay, version, message, base })
    : draftRequest(version, message, base);
}

interface PushFields {
  readonly overlay: unknown;
  readonly version: unknown;
  readonly message: string;
  readonly base: string | undefined;
}

function pushRequest({ overlay, version, message, base }: PushFields): PublishAsk {
  if (version !== undefined) {
    throw refuse("Expected /version or /overlay, not both");
  }
  if (base === undefined) {
    throw refuse("Expected a full object name at /base");
  }
  return { overlay: pushedOverlay(overlay), message, base };
}

function draftRequest(version: unknown, message: string, base: string | undefined): PublishAsk {
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0) {
    throw refuse("Expected a nonnegative safe integer at /version");
  }
  return { version, message, ...(base !== undefined && { base }) };
}

/** `overlay` once the catalog accepts it, as `PUT /draft` checks one, or a refusal with the catalog's message. */
function pushedOverlay(overlay: unknown) {
  try {
    parseOverlay(overlay, taskFormats);
  } catch (error) {
    if (error instanceof QuasitError && error.code === codes.invalid) {
      throw new Refusal("invalid", error.message);
    }
    throw error;
  }
  return overlay as JsonObject;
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
