import * as api from "@quasit/api";

import { ClientError, isObject, serverSender } from "../server/request.js";

/** The stored settings document and the version it was stored as, as `GET /settings` answers them. */
export interface StoredSettings {
  readonly version: number;
  readonly settings: Record<string, unknown>;
}

const isVersion = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/**
 * Ask the server at `server` for its settings document, waiting `timeoutMs` at most for the whole answer. Its
 * `problems` are left out: they are what the server makes of the document, not part of it.
 */
export async function readSettings(server: string, timeoutMs = 30_000): Promise<StoredSettings> {
  const body: unknown = await api.readSettings({ via: serverSender(server, { timeoutMs }) });
  if (!isObject(body) || !isVersion(body.version) || !isObject(body.settings)) {
    throw new ClientError("The server's answer is not a settings document");
  }
  return { version: body.version, settings: body.settings };
}

/** What `PUT /settings` answers once it has stored a document: the new version and what the server cannot run. */
export interface AppliedSettings {
  readonly version: number;
  readonly problems: readonly unknown[];
}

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
  const body: unknown = await api.writeSettings(sent, { via }).catch((error: unknown) => {
    if (error instanceof ClientError && error.message === conflict) {
      throw new ClientError(conflict + ": the settings changed after they were read, so run the command again");
    }
    throw error;
  });
  if (!isObject(body) || !isVersion(body.version) || !Array.isArray(body.problems)) {
    throw new ClientError("The server's answer is not a stored settings document");
  }
  return { version: body.version, problems: body.problems };
}
