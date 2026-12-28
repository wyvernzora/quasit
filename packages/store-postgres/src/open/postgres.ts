import { Client } from "pg";

import type { KeyValueStore, LeaseStore, RunStore, SecretStore, TriggerStore } from "@quasit/core";

import { failure } from "../failure.js";
import { startLockSession } from "../lock/session.js";

import { trackedSockets, type TrackedSockets } from "./sockets.js";
import { endTimeoutMs, storesOnPool } from "./stores.js";

export interface PostgresOptions {
  /** How long to wait for a connection. Defaults to 5,000. */
  readonly connectionTimeoutMs?: number;
  /** The server cancels a statement, or ends a session idle in a transaction, after this. Defaults to 5,000. */
  readonly statementTimeoutMs?: number;
  /** The 32-byte AES-256-GCM key that seals `secrets`, which is undefined without one. */
  readonly secretKey?: Uint8Array;
}

export interface PostgresStores {
  readonly runs: RunStore;
  readonly triggers: TriggerStore;
  readonly leases: LeaseStore;
  readonly keyValues: KeyValueStore;
  /**
   * Key-value entries on the lock session, for a write that only the server holding the lock may make. Once the session
   * is gone, every call fails with `unavailable`, as `Lost the database lock` when the loss has been noticed.
   */
  readonly lockedKeyValues: KeyValueStore;
  readonly secrets: SecretStore | undefined;
  /** Resolves if the connection that holds the lock ends or fails before `close()`. Never rejects. */
  readonly lost: Promise<void>;
  /** Ends the pool, then releases the lock, destroying after a second any connection that has not ended. Idempotent. */
  close(): Promise<void>;
}

/** Whether `close()` has begun, and whether the lock connection has ended or failed. */
export interface LockState {
  closing: boolean;
  dropped: boolean;
}

/** Open the stores on a real server. Rejects without opening a pool if another session holds the lock. */
export async function openPostgres(connectionString: string, options: PostgresOptions = {}): Promise<PostgresStores> {
  const { connectionTimeoutMs = 5_000, statementTimeoutMs = 5_000, secretKey } = options;
  const sockets = trackedSockets();
  const config = connectionConfig(connectionString, sockets, connectionTimeoutMs, statementTimeoutMs);
  const state: LockState = { closing: false, dropped: false };
  let lock: Client | undefined;
  let lost: Promise<void> | undefined;
  try {
    // ponytail: this side notices a silent network partition only when keep-alive gives up: 10 s idle, then the
    // 10 probes 1 s apart that Node sets, so about 20 s, while the database drops the lock after about a minute (see
    // keepAlive). A replacement server can start only after that minute. Poll the lock connection if this side must
    // stop sooner after a partition.
    const client = new Client({ ...config, keepAlive: true, keepAliveInitialDelayMillis: 10_000 });
    lock = client;
    lost = watchLock(client, state);
    await startLockSession(client);
  } catch (error) {
    state.closing = true;
    await sockets.end(async () => lock?.end(), endTimeoutMs).catch(() => undefined);
    throw failure(error, "Could not open the database");
  }
  return storesOnPool({ config, sockets, lockClient: lock, lost, state, secretKey });
}

function connectionConfig(
  connectionString: string,
  sockets: TrackedSockets,
  connectionTimeoutMs: number,
  statementTimeoutMs: number,
) {
  return {
    connectionString,
    stream: sockets.stream,
    connectionTimeoutMillis: connectionTimeoutMs,
    statement_timeout: statementTimeoutMs,
    idle_in_transaction_session_timeout: statementTimeoutMs,
    // A client-side bound for a server that stops answering. The server's own timeout fires first.
    query_timeout: statementTimeoutMs + 1_000,
  };
}

/** Resolves once the lock connection ends or fails, unless `close()` has begun. */
function watchLock(client: Client, state: LockState) {
  return new Promise<void>(resolve => {
    const markDropped = () => {
      state.dropped = true;
      if (!state.closing) {
        resolve();
      }
    };
    client.on("error", markDropped);
    client.on("end", markDropped);
  });
}
