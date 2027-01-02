import type { Socket } from "node:net";
import { TLSSocket } from "node:tls";

const connectTimeoutMs = 10_000;

/** A socket that waited for another request can be new or used, and Node does not tell whether its TLS is done. */
const connectedSockets = new WeakSet<Socket>();

/** Resolves once the connection is made, with TLS where it has any. Every socket comes here as soon as it has a request. */
export function connected(socket: Socket): Promise<void> {
  if (connectedSockets.has(socket)) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new DOMException("The connection was not made in time", "TimeoutError"));
    }, connectTimeoutMs);
    socket.once("close", () => {
      clearTimeout(timer);
    });
    socket.once(socket instanceof TLSSocket ? "secureConnect" : "connect", () => {
      clearTimeout(timer);
      connectedSockets.add(socket);
      resolve();
    });
  });
}
