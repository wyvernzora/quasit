import { parseOverlay } from "@quasit/catalog";
import { codes, type JsonObject, QuasitError } from "@quasit/core";

import { taskFormats } from "../server/drivers.js";
import { isObject } from "../request/test-plan.js";

/** The rule for a draft's name, stated by the message that refuses one. */
const namePattern = /^[a-z0-9][a-z0-9-]{0,62}$/;

export const nameRule = "A draft name is 1 to 63 characters of a-z, 0-9 and -, and does not start with -";

export const draftName = (name: string) => namePattern.test(name);

export const objectName = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * What `PUT /drafts/<name>` writes: the body's shape, worded as `PUT /settings` words it, with `base` a full object
 * name if given, and then the overlay, which the catalog validates completely with the server's task formats and its
 * default limits, and nothing else checks, so a draft may hold files that do not load. A refusal is an `invalid`
 * `QuasitError` whose message names a path and a rule, never a file's text.
 */
export function draftRequest(body: unknown): { version: number; overlay: JsonObject; base?: string } {
  const refuse = (message: string) => new QuasitError(codes.invalid, message);
  if (!isObject(body)) throw refuse("Expected an object at /");
  const unknown = Object.keys(body).find(key => key !== "version" && key !== "overlay" && key !== "base");
  if (unknown !== undefined) throw refuse("Unknown field in /");
  const { version, overlay, base } = body;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0)
    throw refuse("Expected a nonnegative safe integer at /version");
  if (base !== undefined && (typeof base !== "string" || !objectName.test(base)))
    throw refuse("Expected a full object name at /base");
  parseOverlay(overlay, taskFormats);
  return { version, overlay: overlay as JsonObject, ...(base !== undefined && { base }) };
}
