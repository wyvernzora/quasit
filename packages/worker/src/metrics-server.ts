import { once } from "node:events";
import { createServer } from "node:http";

import type { Registry } from "@prometheus-io/client";

/** Serve only the worker's registry on a separate, explicitly enabled HTTP listener. */
export async function listenMetrics(registry: Registry, port: number, host = "127.0.0.1") {
  const server = createServer((request, response) => {
    if (request.url !== "/metrics") return response.writeHead(404).end();
    if (request.method !== "GET") return response.writeHead(405, { Allow: "GET" }).end();
    void registry.metrics().then(
      body => response.writeHead(200, { "Content-Type": registry.contentType }).end(body),
      () => response.writeHead(500).end(),
    );
  });
  server.listen(port, host);
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing metrics address");
  return {
    port: address.port,
    async close() {
      const stopped = once(server, "close");
      server.close();
      server.closeAllConnections();
      await stopped;
    },
  };
}
