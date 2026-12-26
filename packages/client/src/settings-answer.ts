import { ClientError, isObject, requestServer } from "./server-request.js";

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
  const body = await requestServer(server, "/settings", timeoutMs);
  if (!isObject(body) || !isVersion(body.version) || !isObject(body.settings))
    throw new ClientError("The server's answer is not a settings document");
  return { version: body.version, settings: body.settings };
}
