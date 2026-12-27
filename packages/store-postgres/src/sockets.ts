import { Socket } from "node:net";

/** The sockets of every connection a store opens, so that a close can destroy those whose peer stopped answering. */
export function trackedSockets() {
  const open = new Map<Socket, Promise<unknown>>();
  return {
    /** For the `stream` option of a `pg` Client or Pool. */
    stream: () => {
      const socket = new Socket();
      // `pg` listens for errors only once it has started connecting. One it throws before that must not end the process.
      socket.on("error", () => undefined);
      open.set(
        socket,
        new Promise(resolve => {
          socket.once("close", () => {
            open.delete(socket);
            resolve(undefined);
          });
        }),
      );
      return socket;
    },
    /**
     * Run `graceful` and wait until every socket has closed. After `ms`, destroy each socket that is still open and stop
     * waiting for `graceful`, which cannot finish once its connections are gone.
     */
    async end(graceful: () => Promise<void>, ms: number) {
      const expired = Promise.withResolvers<undefined>();
      const timer = setTimeout(() => {
        for (const socket of open.keys()) socket.destroy();
        expired.resolve(undefined);
      }, ms);
      try {
        await Promise.race([graceful(), expired.promise]);
        await Promise.all(open.values());
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
