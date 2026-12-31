import type { RequestListener } from "node:http";

import { connectionsOf, type ConnectionDriver } from "@quasit/connections";
import { httpConnection } from "@quasit/driver-http";

import { secretsOf } from "../../../connections/test/secrets.js";
import { serve as serveOver } from "../../../connections/test/support/server.js";

export type { Received } from "../../../connections/test/support/server.js";

export const secret = "Bearer s3cr3t-token-value";

/** A local HTTP server that records every request it receives. It closes when the test finishes. */
export const serve = (handler: RequestListener = (_, response) => response.end()) => serveOver("http", handler);

/** Load one HTTP connection named tickets-api and return its request tool, with what closes the connection. */
export async function connectHttp(baseUrl: string, http: ConnectionDriver = httpConnection) {
  const source = {
    "tickets-api": { driver: "http", baseUrl, auth: { header: "Authorization", secret: "token" } },
  };
  const { sources, close } = connectionsOf(source, secretsOf({ token: secret }), { http });
  const [tool] = (await sources[0]?.list(AbortSignal.timeout(1000))) ?? [];
  if (!tool) {
    throw new Error("Expected the request tool");
  }
  return { tool, close };
}

/** The request tool of a connection that is left open. */
export async function requestTool(baseUrl: string) {
  const { tool } = await connectHttp(baseUrl);
  return tool;
}
