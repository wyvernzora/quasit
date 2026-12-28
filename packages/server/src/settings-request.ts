import { settingsDocument } from "./settings-document.js";
import { settingsSecrets } from "./settings-secrets.js";
import { isObject } from "./test-plan-request.js";

/** What `PUT /settings` checks before it writes: the body's shape, the document's, and the secrets it sets with it. */
export async function settingsRequest(body: unknown) {
  if (!isObject(body)) throw new Error("Expected an object at /");
  const unknown = Object.keys(body).find(key => !["version", "settings", "secrets"].includes(key));
  if (unknown !== undefined) throw new Error("Unknown field in /");
  const { version } = body;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0)
    throw new Error("Expected a nonnegative safe integer at /version");
  const settings = await settingsDocument(body.settings, "/settings");
  return { version, settings, secrets: await settingsSecrets(body.secrets, settings.connections) };
}
