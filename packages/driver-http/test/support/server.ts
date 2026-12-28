import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { onTestFinished } from "vitest";

import { connectionsOf } from "@quasit/connections";
import { httpConnection } from "@quasit/driver-http";

import { secretsOf } from "../../../connections/test/secrets.js";
export const secret = "Bearer s3cr3t-token-value";

export interface Received {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: string;
}

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

/** A local server that records every request it receives. It closes when the test finishes. */
export async function serve(handler: Handler = (_, response) => response.end()) {
  const received: Received[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const { method = "", url = "", headers } = request;
      received.push({ method, url, headers, body: Buffer.concat(chunks).toString() });
      handler(request, response);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(async () => {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
  });
  const { port } = server.address() as AddressInfo;
  return { server, received, origin: `http://127.0.0.1:${String(port)}` };
}

/** Load one HTTP connection named tickets-api and return its request tool. */
export async function requestTool(baseUrl: string) {
  const source = {
    "tickets-api": { driver: "http", baseUrl, auth: { header: "Authorization", secret: "token" } },
  };
  const { sources } = connectionsOf(source, secretsOf({ token: secret }), { http: httpConnection });
  const [tool] = (await sources[0]?.list(AbortSignal.timeout(1000))) ?? [];
  if (!tool) {
    throw new Error("Expected the request tool");
  }
  return tool;
}
