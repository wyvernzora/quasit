import { type Client, Pool, type PoolConfig } from "pg";

import type { Ownership } from "../lock/ownership.js";
import { SerializedSession } from "../lock/serialized.js";
import { lockStores } from "../lock/stores.js";
import { postgresKeyValueStore } from "../key-values/store.js";
import { postgresLeaseStore } from "../leases/store.js";
import { postgresRunStore } from "../runs/store.js";
import { postgresSecretStore } from "../secrets/store.js";
import { postgresTriggerStore } from "../triggers/store.js";

import type { PostgresStores } from "./postgres.js";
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
  readonly ownership: Ownership;
  readonly decisionTimeoutMs: number;
}

export function storesOnPool(setup: PoolSetup): PostgresStores {
  const { config, sockets, lockClient, ownership, decisionTimeoutMs } = setup;
  const pool = new Pool(config);
  // An idle connection that fails leaves the pool, and the next query opens another.
  pool.on("error", () => undefined);
  let ended: Promise<void> | undefined;
  const session = new SerializedSession(lockClient, ownership, decisionTimeoutMs);
  // Marked on the lock session, so that once it is gone, and another server may hold the lock, nothing is marked.
  const locked = lockStores(session, ownership.dropped);
  async function end() {
    await session.drain();
    // Not sooner, since a session lost under work that was admitted is a loss.
    ownership.retire();
    await sockets.end(() => pool.end().then(() => lockClient.end()), endTimeoutMs);
  }
  return {
    runs: { ...postgresRunStore(pool), interruptUnfinished: locked.interruptUnfinished },
    triggers: postgresTriggerStore(pool),
    leases: postgresLeaseStore(pool),
    keyValues: postgresKeyValueStore(pool),
    lockedKeyValues: locked.keyValues,
    secrets: postgresSecretStore(pool),
    decide: work => session.decide(work),
    lost: ownership.lost,
    close() {
      ended ??= end();
      return ended;
    },
  };
}
