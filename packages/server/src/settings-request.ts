import { settingsDocument } from "./settings-document.js";
import { isObject } from "./test-plan-request.js";

/** What `PUT /settings` checks before it writes: the body's shape and then the document's. */
export async function settingsRequest(body: unknown) {
  if (!isObject(body)) throw new Error("Expected an object at /");
  const unknown = Object.keys(body).find(key => key !== "version" && key !== "settings");
  if (unknown !== undefined) throw new Error("Unknown field in /");
  const { version } = body;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0)
    throw new Error("Expected a nonnegative safe integer at /version");
  return { version, settings: await settingsDocument(body.settings, "/settings") };
}
