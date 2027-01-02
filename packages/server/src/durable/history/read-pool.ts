import { DBOSClient } from "@dbos-inc/dbos-sdk";
// Internal, since no option of the client limits how often it repeats a read whose connection was lost.
import { runWithAbortableDbRetries } from "@dbos-inc/dbos-sdk/internal/context";
import { Client, type ClientConfig, Pool } from "pg";

import { type TrackedSockets, trackedSockets } from "../../store/open/sockets.js";
import type { Queryable } from "../../store/queryable.js";
import { type LibraryLog, libraryLogger } from "../library-log.js";
import { applicationName } from "../library.js";
import type { RunLibrary } from "../records.js";

export interface SealedReadsOptions {
  /** The library's database, with its host, user and name in the URL. */
  readonly url: string;
  /** The most database sessions there are at once. Defaults to 2. */
  readonly sessions?: number;
  /** How long a read waits for a session, also for one that has to connect. Defaults to 5,000. */
  readonly connectionTimeoutMs?: number;
  /** The server cancels a statement after this. Defaults to 5,000. */
  readonly statementTimeoutMs?: number;
  /**
   * A session whose query has no answer after this is destroyed, as when the peer has gone silent. Defaults to 6,000.
   * Keep it above the statement timeout, so that a server that still answers ends the statement itself.
   */
  readonly watchdogMs?: number;
  readonly log?: LibraryLog;
}

export interface SealedReads extends Pick<RunLibrary, "listWorkflows"> {
  /**
   * What `read` answers from one view of the database, on a session that nothing else uses meanwhile and that can write
   * nothing. Each statement has the limits of the session. After any failure the session is destroyed, not used again.
   */
  readView<T>(read: (db: Queryable) => Promise<T>): Promise<T>;
  /**
   * Takes no more reads, gives those under way a second, and resolves once every connection is closed. The server itself can take until the statement
   * timeout to notice that a statement has lost its client. Idempotent.
   */
  close(): Promise<void>;
}

/** Aborted from the start, so the library throws the first failure instead of repeating the read. */
const neverRepeat = AbortSignal.abort();

/**
 * The library's client on a pool that nothing else uses, on which a read settles within the connection timeout and the
 * watchdog together. It is tried once, and the next read connects again if need be.
 *
 * Only for reads by ID. For any other the library checks a session out itself, and gives it back to the pool also when
 * the watchdog has ended its query. Not for use inside a run, its steps included, where the library repeats a read
 * whatever the signal says.
 *
 * Rejects, with every connection closed, if the database was reached but then failed or cannot be read. One that cannot
 * be reached is no error here.
 */
export async function openSealedReads(options: SealedReadsOptions): Promise<SealedReads> {
  const sockets = trackedSockets();
  const pool = new Pool({
    connectionString: options.url,
    Client: sessionsOn(sockets),
    max: options.sessions ?? 2,
    connectionTimeoutMillis: options.connectionTimeoutMs ?? 5_000,
    statement_timeout: options.statementTimeoutMs ?? 5_000,
    query_timeout: options.watchdogMs ?? 6_000,
  });
  // An idle session that fails leaves the pool, and the next read opens another.
  pool.on("error", () => undefined);
  let closed: Promise<void> | undefined;
  const close = () => {
    closed ??= sockets.end(() => pool.end(), 1_000);
    return closed;
  };
  try {
    const client = await DBOSClient.create({
      systemDatabaseUrl: options.url,
      systemDatabasePool: pool,
      applicationName,
      logger: libraryLogger(options.log),
    });
    return {
      listWorkflows: input => runWithAbortableDbRetries(neverRepeat, () => client.listWorkflows(input)),
      readView: read => inView(pool, read),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

/** As `readView`, on a session of this pool. */
export async function inView<T>(pool: Pool, read: (db: Queryable) => Promise<T>) {
  const session = await pool.connect();
  try {
    await session.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    const answer = await read(session);
    await session.query("COMMIT");
    session.release();
    return answer;
  } catch (error) {
    session.release(true);
    throw error;
  }
}

/**
 * Sessions whose socket is destroyed as soon as the pool no longer counts them. The pool itself forgets one that failed
 * to connect without closing its socket, and ends any other with a goodbye that a silent peer never answers. It counts
 * a session from before it connects until that has failed or until it ends the session, and never uses it again.
 */
const sessionsOn = (sockets: TrackedSockets) =>
  class extends Client {
    readonly #socket;

    constructor(config?: ClientConfig) {
      const socket = sockets.stream();
      super({ ...config, stream: () => socket });
      // The pool listens only while a session is idle or has a query of the pool's own.
      this.on("error", () => undefined);
      this.#socket = socket;
    }

    override connect(): Promise<Client>;
    override connect(callback: (error: Error | null) => void): void;
    override connect(callback?: (error: Error | null) => void) {
      if (!callback) {
        return super.connect();
      }
      super.connect((error: Error | null) => {
        if (error) {
          this.#socket.destroy();
        }
        callback(error);
      });
    }

    override end(): Promise<void>;
    override end(callback: () => void): void;
    override end(callback?: () => void) {
      const ended = super.end();
      this.#socket.destroy();
      if (!callback) {
        return ended;
      }
      void ended.then(callback);
    }
  };
