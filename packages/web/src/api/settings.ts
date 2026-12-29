import * as api from "@quasit/api";

import type { SettingsAnswer } from "../settings/document.js";

import { via } from "./client.js";

/** The settings with members this page does not know, which it sends back as read and the document does not name. */
type Stored = api.StoredSettings & { settings: Record<string, unknown> };

export const readSettings = async (): Promise<SettingsAnswer> => (await api.readSettings({ via })) as Stored;

/** The document over the version it was read at, with the secrets to set beside it. */
type Written = Readonly<Omit<Parameters<typeof api.writeSettings>[0], "settings">> & { readonly settings: object };

/** Write a whole document. What it holds is checked by the server and not here. */
export const writeSettings = async (body: Written): Promise<SettingsAnswer> =>
  (await api.writeSettings(body, { via })) as Stored;
