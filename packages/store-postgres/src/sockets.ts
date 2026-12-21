import { Socket } from "node:net";

/** The sockets of every connection a store opens, so that a close can destroy those whose peer stopped answering. */
export function trackedSockets() {
  const open = new Set<Socket>();
  return {
    /** For the `stream` option of a `pg` Client or Pool. */
    stream: () => {
      const socket = new Socket();
      open.add(socket);
      socket.once("close", () => open.delete(socket));
      return socket;
    },
    /** Run `graceful` and wait until every socket has closed. After `ms`, destroy each socket that is still open. */
    async end(graceful: () => Promise<void>, ms: number) {
      const timer = setTimeout(() => {
        for (const socket of open) socket.destroy();
      }, ms);
      try {
        await graceful();
        await Promise.all([...open].map(socket => new Promise(resolve => socket.once("close", resolve))));
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
