import { once } from "node:events";
import { createConnection, createServer, type Socket } from "node:net";

/**
 * A TCP relay in front of the database, like a proxy on the path to it. `silence()` makes it stop forwarding in both
 * directions, the end of a stream included, while every socket stays open, so each side waits on a peer that never
 * answers. `silence(n)` does so only for the nth connection, counted from 0 in the order they were made. `close()`
 * destroys every socket. It listens on a free port unless one is given.
 */
export async function openRelay(url: string, port = 0) {
  const target = new URL(url);
  const sockets = new Set<Socket>();
  const silent: boolean[] = [];
  const server = createServer({ allowHalfOpen: true }, client => {
    const index = silent.push(false) - 1;
    const upstream = createConnection({ host: target.hostname, port: Number(target.port), allowHalfOpen: true });
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on("error", () => undefined).on("close", () => sockets.delete(socket));
    }
    const forward = (from: Socket, to: Socket) => {
      from.on("data", (chunk: Buffer) => {
        if (!silent[index] && !to.destroyed) {
          to.write(chunk);
        }
      });
      from.on("end", () => {
        if (!silent[index]) {
          to.end();
        }
      });
    };
    forward(client, upstream);
    forward(upstream, client);
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const relayed = new URL(url);
  relayed.host = `127.0.0.1:${String((server.address() as { port: number }).port)}`;
  return {
    url: relayed.toString(),
    silence(index?: number) {
      for (let i = 0; i < silent.length; i++) {
        if (index === undefined || index === i) {
          silent[i] = true;
        }
      }
    },
    async close() {
      const closed = new Promise(resolve => server.close(resolve));
      for (const socket of sockets) {
        socket.destroy();
      }
      await closed;
    },
  };
}
