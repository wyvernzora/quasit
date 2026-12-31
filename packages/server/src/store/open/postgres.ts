import { Client } from "pg";

import type { KeyValueStore, LeaseStore, RunStore, TriggerStore } from "@quasit/core";

import { failure } from "../failure.js";
import type { DecisionScope } from "../lock/decision.js";
import { type Ownership, watchOwnership } from "../lock/ownership.js";
import { startLockSession } from "../lock/session.js";
import type { StoredSecrets } from "../secrets/store.js";

import { trackedSockets, type TrackedSockets } from "./sockets.js";
import { endTimeoutMs, storesOnPool } from "./stores.js";

export interface PostgresOptions {
  /** How long to wait for a connection. Defaults to 5,000. */
  readonly connectionTimeoutMs?: number;
  /** The server cancels a statement, or ends a session idle in a transaction, after this. Defaults to 5,000. */
  readonly statementTimeoutMs?: number;
  /**
   * How long the work of a decision may take, before it is rolled back. Defaults to four fifths of the statement
   * timeout, so that work that stalls is given up before the server ends its session, and the lock with it.
   */
  readonly decisionTimeoutMs?: number;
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
  /**
   * Do `work` in one transaction on the lock session, so that what it decides is committed only while the lock is held.
   * Every other statement of the session waits, so prepare anything slow before. Never tried again.
   *
   * If `work` throws, all is rolled back and what it threw comes out as it is. If an operation failed that `work` went
   * on after, all is rolled back too, and that failure comes out. An `UnknownCommitError` says that the outcome is not
   * known. The session is given up then, and `lost` resolves, as it does when a rollback is not confirmed.
   */
  readonly decide: <Result>(work: (scope: DecisionScope) => Promise<Result>) => Promise<Result>;
  /** Kept as Postgres keeps text and not sealed, so the caller seals a value before it sets it. */
  readonly secrets: StoredSecrets;
  /**
   * Resolves if the connection that holds the lock ends or fails before `close()` has waited for what uses it, or if it
   * is given up, since a statement on it was not answered, the begin or end of a decision was not confirmed, or what a
   * decision had started did not end. Never rejects.
   */
  readonly lost: Promise<void>;
  /**
   * Refuses new work on the lock session and waits for the work it has. Then ends the pool and releases the lock,
   * destroying after a second any connection that has not ended. Idempotent.
   */
  close(): Promise<void>;
}

/** Open the stores on a real server. Rejects without opening a pool if another session holds the lock. */
export async function openPostgres(connectionString: string, options: PostgresOptions = {}): Promise<PostgresStores> {
  const { connectionTimeoutMs = 5_000, statementTimeoutMs = 5_000 } = options;
  const { decisionTimeoutMs = statementTimeoutMs * 0.8 } = options;
  const sockets = trackedSockets();
  const config = connectionConfig(connectionString, sockets, connectionTimeoutMs, statementTimeoutMs);
  let lock: Client | undefined;
  let ownership: Ownership | undefined;
  try {
    // ponytail: this side notices a silent network partition only when keep-alive gives up: 10 s idle, then the
    // 10 probes 1 s apart that Node sets, so about 20 s, while the database drops the lock after about a minute (see
    // keepAlive). A replacement server can start only after that minute. Poll the lock connection if this side must
    // stop sooner after a partition.
    lock = new Client({ ...config, keepAlive: true, keepAliveInitialDelayMillis: 10_000 });
    ownership = watchOwnership(lock);
    await startLockSession(lock);
  } catch (error) {
    ownership?.retire();
    await sockets.end(async () => lock?.end(), endTimeoutMs).catch(() => undefined);
    throw failure(error, "Could not open the database");
  }
  return storesOnPool({ config, sockets, lockClient: lock, ownership, decisionTimeoutMs });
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
