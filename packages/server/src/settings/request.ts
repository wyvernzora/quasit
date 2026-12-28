import type { Json } from "@quasit/core";

import { settingsDocument } from "./document.js";
import { settingsSecrets } from "./secrets.js";

/** A `PUT /settings` body that the API document's check let through. */
export interface SettingsBody {
  readonly version: number;
  readonly settings: Json;
  readonly secrets?: Readonly<Record<string, string>>;
}

/**
 * What `PUT /settings` checks before it writes, beyond the shape the API document gives the body: the document's own
 * rules, as a settings file is checked, and that each secret it sets is one a connection of it names.
 */
export async function settingsRequest(body: SettingsBody) {
  const settings = await settingsDocument(body.settings, "/settings");
  return { version: body.version, settings, secrets: await settingsSecrets(body.secrets, settings.connections) };
}
