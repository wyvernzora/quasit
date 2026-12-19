import type { ICredentialDataDecryptedObject } from "n8n-workflow";

import { codes, connect, QuasitError, type Client } from "@quasit/client";

import { connectionOptions } from "./connection-options.js";

type Directory = Pick<Client, "listWorkers" | "listModels">;

// Raw transport errors and remote messages can contain sensitive connection details.
function discoveryError(error: unknown, tls: boolean) {
  if (error instanceof QuasitError) {
    if (error.code === codes.unauthorized) return new Error("Quasit rejected the bearer token.");
    if (error.code === codes.unavailable) return new Error("Worker unavailable. Select a worker again.");
    if (error.code === codes.version) return new Error("The Quasit protocol versions are incompatible.");
  }
  if (tls) return new Error("Quasit discovery failed. Check the endpoint, TLS server name and CA certificate.");
  return new Error("Quasit discovery failed. Check the endpoint and enable TLS outside 127.0.0.1 or ::1.");
}

/** Authenticate each editor request independently and close the connection before returning. */
export async function discover<T>(
  credentials: ICredentialDataDecryptedObject | undefined,
  query: (client: Directory) => Promise<T>,
): Promise<T> {
  const options = connectionOptions(credentials);
  try {
    const client = await connect(options);
    try {
      return await query(client);
    } finally {
      client.close();
    }
  } catch (error) {
    throw discoveryError(error, !!options.tls);
  }
}
