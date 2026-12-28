import { type Client, Pool, type PoolConfig } from "pg";

import { lockStores } from "../lock/stores.js";
import { postgresKeyValueStore } from "../key-values/store.js";
import { postgresLeaseStore } from "../leases/store.js";
import { postgresRunStore } from "../runs/store.js";
import { postgresSecretStore } from "../secrets/store.js";
import { postgresTriggerStore } from "../triggers/store.js";

import type { LockState, PostgresStores } from "./postgres.js";
import type { TrackedSockets } from "./sockets.js";

/**
 * How long `close()` lets the connections end gracefully before it destroys their sockets. Ending sends one message and
 * waits for the database to close the connection, so it only takes this long when the peer has stopped answering.
 */
export const endTimeoutMs = 1_000;

interface PoolSetup {
  readonly config: PoolConfig;
  readonly sockets: TrackedSockets;
  readonly lockClient: Client;
  readonly lost: Promise<void>;
  readonly state: LockState;
  readonly secretKey: Uint8Array | undefined;
}

export function storesOnPool({ config, sockets, lockClient, lost, state, secretKey }: PoolSetup): PostgresStores {
  const pool = new Pool(config);
  // An idle connection that fails leaves the pool, and the next query opens another.
  pool.on("error", () => undefined);
  let ended: Promise<void> | undefined;
  // Marked on the lock session, so that once it is gone, and another server may hold the lock, nothing is marked.
  const locked = lockStores(lockClient, () => state.dropped);
  return {
    runs: { ...postgresRunStore(pool), interruptUnfinished: locked.interruptUnfinished },
    triggers: postgresTriggerStore(pool),
    leases: postgresLeaseStore(pool),
    keyValues: postgresKeyValueStore(pool),
    lockedKeyValues: locked.keyValues,
    secrets: secretKey && postgresSecretStore(pool, secretKey),
    lost,
    close() {
      state.closing = true;
      ended ??= sockets.end(() => pool.end().then(() => lockClient.end()), endTimeoutMs);
      return ended;
    },
  };
}
