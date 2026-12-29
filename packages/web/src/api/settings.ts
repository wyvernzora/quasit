import * as api from "@quasit/api";

import { via } from "./client.js";

export const readSettings = () => api.readSettings({ via });

/** Write a whole document over the version it was read at, with the secrets to set beside it. */
export const writeSettings = (body: api.WriteSettingsBody) => api.writeSettings(body, { via });
