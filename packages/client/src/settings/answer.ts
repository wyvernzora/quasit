import * as api from "@quasit/api";

import { ClientError, serverSender } from "../server/request.js";

/** The stored settings document and the version it was stored as, as `GET /settings` answers them. */
export type StoredSettings = Pick<api.StoredSettings, "version" | "settings">;

/**
 * Ask the server at `server` for its settings document, waiting `timeoutMs` at most for the whole answer. Its
 * `problems` are left out: they are what the server makes of the document, not part of it.
 */
export async function readSettings(server: string, timeoutMs = 30_000): Promise<StoredSettings> {
  const { version, settings } = await api.readSettings({ via: serverSender(server, { timeoutMs }) });
  return { version, settings };
}

/** What `PUT /settings` answers once it has stored a document: the new version and what the server cannot run. */
export type AppliedSettings = Pick<api.StoredSettings, "version" | "problems">;

/** The line of a `409`, which only a write between the read of the version and the write that names it causes. */
const conflict = "The server answered 409 conflict";

/**
 * Replace the whole settings document of the server at `server` with `settings`, over the version it holds now,
 * waiting `timeoutMs` at most for each answer. The server checks the document, and its refusal is the failure.
 */
export async function applySettings(server: string, settings: unknown, timeoutMs = 30_000): Promise<AppliedSettings> {
  const { version } = await readSettings(server, timeoutMs);
  // The server checks the document, so whatever the file held is sent.
  const sent = { version, settings: settings as api.WrittenSettings };
  const via = serverSender(server, { timeoutMs });
  const stored = await api.writeSettings(sent, { via }).catch((error: unknown) => {
    if (error instanceof ClientError && error.message === conflict) {
      throw new ClientError(conflict + ": the settings changed after they were read, so run the command again");
    }
    throw error;
  });
  return { version: stored.version, problems: stored.problems };
}
