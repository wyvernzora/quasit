import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import { createServer as createTlsServer } from "node:tls";

import { createAcceptor } from "./connection.js";
import { configure, type WorkerOptions } from "./options.js";
import { Metrics } from "./metrics.js";
import { listenMetrics } from "./metrics-server.js";

/**
 * Start a standalone worker and resolve when its TCP or TLS listener is ready.
 * The returned handle exposes both bound ports and a snapshot of the worker counters.
 * Await close() to abort active sessions, drain runtime work and finish credential writes.
 */
export async function listen(options: WorkerOptions) {
  const { worker, runtime, token, host, port, tls, metrics: endpoint } = configure(options);
  const metrics = new Metrics(endpoint !== undefined);
  const { accept, shutdown } = createAcceptor(worker, runtime, metrics, token);
  const sockets = new Set<Socket>();
  const server = tls ? createTlsServer({ ...tls, handshakeTimeout: 10000 }, accept) : createServer(accept);
  server.maxConnections = 256;
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  const http =
    endpoint && metrics.exporter
      ? await listenMetrics(metrics.exporter.registry, endpoint.port, endpoint.host)
      : undefined;
  try {
    server.listen(port, host);
    await once(server, "listening");
  } catch (error) {
    await http?.close();
    throw error;
  }
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing TCP address");
  return {
    port: address.port,
    metricsPort: http?.port,
    stats: () => structuredClone(metrics.stats),
    async close() {
      const stopped = once(server, "close");
      server.close();
      const drained = shutdown();
      // Also destroy raw sockets that have not completed a TLS handshake yet.
      for (const socket of sockets) socket.destroy();
      await Promise.all([stopped, drained, http?.close()]);
      await runtime.settle();
    },
  };
}
