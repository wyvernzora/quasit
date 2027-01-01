import { Client } from "pg";
import { beforeAll, expect, vi } from "vitest";

import { openDatabase, type RunsDatabase } from "../../../dist/durable/start-up/database.js";
import { openPostgres, type PostgresOptions, type PostgresStores } from "../../../dist/store/open/postgres.js";
import { UnknownCommitError } from "../../../dist/store/lock/decision.js";
import type { Transaction } from "../../../dist/durable/admission/transaction.js";
import type { Queryable } from "../../../dist/store/queryable.js";
import { asAdmin } from "../store/database.js";

/** Long enough for a loaded machine. A test that waits for a limit sets its own. */
const patient = { connectionTimeoutMs: 20_000, statementTimeoutMs: 20_000, decisionTimeoutMs: 20_000 };

export type Query = (text: string, ...given: unknown[]) => Promise<{ command: string }>;

/** The library beside the stores of a server, both on the database of the file, with a table to write to. */
export function decisions(url: () => string, databaseName: string) {
  let library: RunsDatabase;

  beforeAll(async () => {
    library = await openDatabase({ url: url(), sessions: 2 });
    await library.createTables();
    await asAdmin("CREATE TABLE marker (id text PRIMARY KEY)", databaseName);
    return () => library.close();
  });

  /** Open the stores, with the client of their lock session. `parameters` are those of the URL. */
  async function openStores(options: PostgresOptions = {}, parameters = "") {
    const connect = vi.spyOn(Client.prototype, "connect");
    try {
      const stores = await openPostgres(url() + parameters, { ...patient, ...options });
      // The first client that connects. The pool connects none until a store queries.
      const session = connect.mock.contexts[0] as Client;
      return {
        stores,
        session,
        database: { client: library.client, decide: stores.decide },
        /** Do the work, whose next commit on the session never arrives, or arrives and only its answer is lost. */
        loseCommit: async (arrives: boolean, work: () => Promise<unknown>) => {
          replace(session, "COMMIT", async query => {
            await (arrives && query("COMMIT"));
            throw new Error("Query read timeout");
          });
          await expect(work()).rejects.toThrow(UnknownCommitError);
        },
      };
    } finally {
      connect.mockRestore();
    }
  }

  /** What a session of its own sees, with the transaction that wrote each row. */
  async function seen(id: string) {
    const sql = `SELECT 'marker' AS what, xmin::text AS writer FROM marker WHERE id = $1
      UNION ALL SELECT status, xmin::text FROM dbos.workflow_status WHERE workflow_uuid = $1
      UNION ALL SELECT 'input', xmin::text FROM dbos.workflow_input WHERE workflow_uuid = $1`;
    return (await asAdmin(sql, databaseName, [id])).rows as { what: string; writer: string }[];
  }

  return {
    library: () => library.client,
    openStores,
    /** Open the stores of the next server, once the database has released the lock. */
    takeOver: () => vi.waitFor(() => openStores(), 15_000),
    seen,
    seenNames: async (id: string) => (await seen(id)).map(({ what }) => what),
    /** End the session in the database, whose client may notice only later. */
    terminate: (session: Client) =>
      asAdmin("SELECT pg_terminate_backend($1)", undefined, [(session as Client & { processID: number }).processID]),
  };
}

/** What is seen of a decision that wrote a marker and queued a run. */
export const whole = ["marker", "ENQUEUED", "input"];

/** No queue has this name and no workflow that one, so the run only ever lies in the library's tables. */
export const runNamed = (workflowID: string) => ({
  workflowName: "never-registered",
  workflowID,
  queueName: "never-received",
});

export const writeMarker = (db: Queryable, id: string) => db.query("INSERT INTO marker VALUES ($1)", [id]);

export async function writeBoth({ db, enqueue }: Transaction, id: string) {
  await writeMarker(db, id);
  await enqueue(runNamed(id), "input");
}

/** The session does `instead` when it is sent `statement`. */
export function replace(session: Client, statement: string, instead: (query: Query) => Promise<unknown>) {
  const query = session.query.bind(session) as unknown as Query;
  const replaced: Query = (text, ...given) =>
    text === statement ? (instead(query) as Promise<{ command: string }>) : query(text, ...given);
  Object.assign(session, { query: replaced });
}

export const processOf = async (db: Queryable) =>
  ((await db.query("SELECT pg_backend_pid() AS pid")).rows[0] as { pid: number }).pid;

/** The session still takes decisions, and the one before left no transaction open on it. */
export async function expectUsable({ decide }: Pick<PostgresStores, "decide">) {
  const { rows } = await decide(({ db }) => db.query("SELECT pg_current_xact_id_if_assigned() AS open"));
  expect(rows).toEqual([{ open: null }]);
}

/** Hold what `sql` locks from another session, until `release`. `blocked` resolves once another one waits for a lock. */
export async function holdLock(url: string, sql: string) {
  const holder = new Client({ connectionString: url });
  await holder.connect();
  await holder.query("BEGIN");
  await holder.query(sql);
  const waiting = "SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'";
  return {
    blocked: () =>
      vi.waitFor(async () => {
        expect((await asAdmin(waiting, holder.database)).rowCount).toBe(1);
      }, 10_000),
    release: () => holder.end(),
  };
}

/** What was thrown, whatever it is. */
export const thrownBy = (promise: Promise<unknown>) =>
  promise.then(
    () => "nothing was thrown",
    (thrown: unknown) => ({ thrown }),
  );
