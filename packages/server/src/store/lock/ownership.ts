import type { Client } from "pg";

/** Whether this server still owns the database, which it does for as long as the session that holds the lock lives. */
export interface Ownership {
  /** Resolves once ownership is dropped, unless it was retired before. Never rejects. */
  readonly lost: Promise<void>;
  readonly dropped: () => boolean;
  /** Give up the session at once, whether or not its client has noticed anything. Nothing is sent on it again. */
  drop(): void;
  /** From now on the end of the session is no loss. */
  retire(): void;
}

/** Watch the session of a client that has not connected yet. */
export function watchOwnership(client: Client): Ownership {
  const { promise: lost, resolve } = Promise.withResolvers<undefined>();
  let dropped = false;
  let retired = false;
  const drop = () => {
    dropped = true;
    if (!retired) {
      resolve(undefined);
    }
    // Not a polite end, which waits for a peer that may not answer.
    client.connection.stream.destroy();
  };
  client.on("error", drop);
  client.on("end", drop);
  return {
    lost,
    dropped: () => dropped,
    drop,
    retire() {
      retired = true;
    },
  };
}
