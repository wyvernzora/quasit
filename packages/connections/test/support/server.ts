import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type RequestListener } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { createServer as createSocketServer, type AddressInfo, type Socket } from "node:net";
import { createSecureContext, getCACertificates, setDefaultCACertificates, type TlsOptions } from "node:tls";

import { onTestFinished } from "vitest";

const pem = (name: string) => readFileSync(new URL(`tls/${name}.pem`, import.meta.url), "utf8");

/** Names 127.0.0.1 and signs itself. It guards nothing and is good for a hundred years. */
export const identity = { key: pem("key"), cert: pem("certificate") };

/** Trust the certificate of the test servers, as an operator would with NODE_EXTRA_CA_CERTS, until the test finishes. */
export function trustTestServers() {
  const trusted = getCACertificates("default");
  setDefaultCACertificates([...trusted, identity.cert]);
  onTestFinished(() => {
    setDefaultCACertificates(trusted);
  });
}

export type Scheme = "http" | "https";

export interface Received {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

/** A local server that records every request it receives and every host name a TLS client asks it for. It closes when the test finishes. */
export async function serve(scheme: Scheme, handler: RequestListener) {
  const received: Received[] = [];
  const serverNames: string[] = [];
  const listener: RequestListener = (request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const { method = "", url = "", headers } = request;
      received.push({ method, url, headers, body: Buffer.concat(chunks).toString() });
      handler(request, response);
    });
  };
  const SNICallback: TlsOptions["SNICallback"] = (name, answer) => {
    serverNames.push(name);
    answer(null, createSecureContext(identity));
  };
  const server =
    scheme === "https" ? createSecureServer({ ...identity, SNICallback }, listener) : createServer(listener);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(async () => {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
  });
  const { port } = server.address() as AddressInfo;
  const origin = `${scheme}://127.0.0.1:${String(port)}`;
  return { server, received, serverNames, origin, url: (path: string) => new URL(path, origin) };
}

/** A server that never answers a TLS handshake, so a request to it waits for its connection. */
export async function serveNoHandshake() {
  const accepted = Promise.withResolvers<Socket>();
  const server = createSocketServer(socket => {
    socket.on("error", () => undefined).resume();
    accepted.resolve(socket);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => void server.close());
  const { port } = server.address() as AddressInfo;
  return { accepted: accepted.promise, url: new URL(`https://127.0.0.1:${String(port)}`) };
}
