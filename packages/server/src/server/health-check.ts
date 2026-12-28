import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import type { Registry } from "@prometheus-io/client";

export interface HealthCheck {
  /** Start listening. Rejects with the bind failure, such as `EADDRINUSE`, and then nothing listens. */
  listen(): Promise<void>;
  /** Answer from now on. Until then `/healthz` and `/metrics` are answered `503`, because start-up has not completed. */
  open(): void;
  /** The port it listens on, or undefined when it does not listen. */
  readonly port: number | undefined;
  /** Refuse new connections and drop open ones, including idle and half-sent requests. */
  close(): Promise<void>;
}

function reply(response: ServerResponse, status: number, headers: Record<string, string> = {}, body = "") {
  response.writeHead(status, { "Cache-Control": "no-store", "Content-Length": Buffer.byteLength(body), ...headers });
  response.end(body);
}

async function answerProbe(
  request: IncomingMessage,
  response: ServerResponse,
  ready: () => boolean,
  registry: Registry,
) {
  const { url, method } = request;
  if (url !== "/healthz" && url !== "/metrics") {
    reply(response, 404);
  } else if (method !== "GET" && method !== "HEAD") {
    reply(response, 405, { Allow: "GET, HEAD" });
  } else if (!ready()) {
    reply(response, 503);
  } else if (url === "/healthz") {
    reply(response, 200, { "Content-Type": "text/plain; charset=utf-8" }, "ok\n");
  } else {
    reply(response, 200, { "Content-Type": registry.contentType }, await registry.metrics());
  }
}

/**
 * Answer `/healthz` and `/metrics` on `port` on every interface, because a container's probe comes from outside its
 * loopback. Without a port nothing listens. Both answer `503` with no body until `open()`. Then `/healthz` answers the
 * constant `ok`, which says nothing about the workspace, its tasks, its runs or the version, and `/metrics` the
 * exposition of `registry`, which a scrape only reads.
 */
export function healthCheck(port: number | undefined, registry: Registry): HealthCheck {
  let ready = false;
  const server = createServer((request, response) => {
    // The body is never read. A request that declares one ends its connection instead of being drained.
    if (request.headers["content-length"] || request.headers["transfer-encoding"]) {
      response.shouldKeepAlive = false;
    }
    // Only collecting the metrics can fail, and that is before anything is written.
    answerProbe(request, response, () => ready, registry).catch(() => {
      reply(response, 500);
    });
  });
  // Without this listener Node sends `100 Continue` first, which invites the body that is never read.
  server.on("checkContinue", (request, response) => server.emit("request", request, response));
  return {
    async listen() {
      if (port === undefined) {
        return;
      }
      server.listen(port);
      await once(server, "listening");
    },
    open() {
      ready = true;
    },
    get port() {
      const address = server.address();
      return typeof address === "object" && address ? address.port : undefined;
    },
    close() {
      const closed = new Promise<void>(resolve => {
        // Also resolves when it never listened.
        server.close(() => {
          resolve();
        });
      });
      server.closeAllConnections();
      return closed;
    },
  };
}
