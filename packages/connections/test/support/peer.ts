import { once } from "node:events";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { createServer as createSecureServer } from "node:tls";

import { onTestFinished } from "vitest";

import { identity, type Scheme } from "./server.js";

export const ok = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok";

/** A peer that knows no HTTP. It keeps every byte that came over its connections and answers each part with `reply`. */
export async function servePeer(scheme: Scheme, reply: (socket: Socket, part: string) => unknown = () => undefined) {
  const sockets: Socket[] = [];
  const parts: string[] = [];
  const accept = (socket: Socket) => {
    sockets.push(socket);
    socket.on("error", () => undefined);
    socket.on("data", (part: Buffer) => {
      parts.push(part.toString("latin1"));
      reply(socket, part.toString("latin1"));
    });
  };
  const server = scheme === "https" ? createSecureServer(identity, accept) : createServer(accept);
  server.on("tlsClientError", () => undefined);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    sockets.forEach(socket => socket.destroy());
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return {
    sockets,
    parts,
    bytes: () => parts.join("").length,
    url: (path = "/") => new URL(path, `${scheme}://127.0.0.1:${String(port)}`),
  };
}
