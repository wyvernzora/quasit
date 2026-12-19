import type { ICredentialDataDecryptedObject } from "n8n-workflow";

import { codes, connect, QuasitError, type Client } from "@quasit/client";

import { connectionOptions } from "./connection-options.js";

type Directory = Pick<Client, "listWorkers" | "listModels">;

function timedOut(error: unknown) {
  if (error instanceof QuasitError) return error.code === codes.timeout;
  if (!(error instanceof Error) || !("code" in error)) return false;
  // node:events.once wraps AbortSignal.timeout's reason in an AbortError.
  return (
    error.code === "ETIMEDOUT" ||
    error.code === "ERR_TLS_HANDSHAKE_TIMEOUT" ||
    (error.code === "ABORT_ERR" && error.cause instanceof Error && error.cause.name === "TimeoutError")
  );
}

// Raw transport errors and remote messages can contain sensitive connection details.
function discoveryError(error: unknown, phase: "connect" | "tls" | "query") {
  if (timedOut(error))
    return new Error(phase === "query" ? "Quasit discovery request timed out." : "Quasit connection timed out.");
  if (error instanceof QuasitError) {
    if (error.code === codes.unauthorized) return new Error("Quasit rejected the bearer token.");
    if (phase === "query" && error.code === codes.unavailable)
      return new Error("Worker unavailable. Select a worker again.");
    if (error.code === codes.version) return new Error("The Quasit protocol versions are incompatible.");
  }
  if (phase === "query") return new Error("Quasit discovery request failed.");
  if (phase === "tls")
    return new Error("Quasit connection failed. Check the endpoint, TLS server name and CA certificate.");
  return new Error("Quasit connection failed. Check the endpoint and enable TLS outside 127.0.0.1 or ::1.");
}

/** Use the same redacted authentication diagnostics in the editor and at execution time. */
export async function openClient(credentials: ICredentialDataDecryptedObject | undefined, signal?: AbortSignal) {
  const options = connectionOptions(credentials);
  try {
    return await connect({ ...options, ...(signal && { signal }) });
  } catch (error) {
    throw discoveryError(error, options.tls ? "tls" : "connect");
  }
}

/** Authenticate each editor request independently and close the connection before returning. */
export async function discover<T>(
  credentials: ICredentialDataDecryptedObject | undefined,
  query: (client: Directory) => Promise<T>,
): Promise<T> {
  const client = await openClient(credentials);
  try {
    return await query(client);
  } catch (error) {
    throw discoveryError(error, "query");
  } finally {
    client.close();
  }
}
