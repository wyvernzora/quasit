import { randomUUID } from "node:crypto";
import { setImmediate } from "node:timers/promises";

import type { Pool, PoolClient } from "pg";
import { afterEach, beforeAll, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { asAdmin, openPool, withPostgres } from "../../support/store/database.js";
import {
  inTransaction,
  type Transaction,
  type TransactionDatabase,
  UnknownCommitError,
} from "../../../dist/durable/admission/transaction.js";
import { openDatabase, type RunsDatabase } from "../../../dist/durable/start-up/database.js";

type Query = (text: string, ...given: unknown[]) => Promise<unknown>;

withPostgres("a transaction that queues a run", (url, databaseName) => {
  let library: RunsDatabase;
  let pool: Pool;
  let id: string;

  beforeAll(async () => {
    library = await openDatabase({ url: url(), sessions: 2 });
    await library.createTables();
    await asAdmin("CREATE TABLE marker (id text PRIMARY KEY)", databaseName);
    await asAdmin("CREATE TABLE checked_late (id text UNIQUE DEFERRABLE INITIALLY DEFERRED)", databaseName);
    return () => library.close();
  });

  beforeEach(() => {
    pool = openPool(url());
    id = randomUUID();
  });

  afterEach(() => pool.end());

  const database = () => ({ client: library.client, pool });

  /** No queue has this name and no workflow that one, so the run only ever lies in the library's tables. */
  const runNamed = (workflowID: string) => ({
    workflowName: "never-registered",
    workflowID,
    queueName: "never-received",
  });
  const queueRun = (transaction: Transaction) => transaction.enqueue(runNamed(id), "input");

  /** Options that the library refuses to queue a run with, since another run has the ID. */
  async function refusedOptions() {
    const taken = runNamed(randomUUID());
    await library.client.enqueue(taken, "first");
    return { ...taken, workflowIDReusePolicy: "reject" } as const;
  }

  async function writeBoth(transaction: Transaction) {
    await transaction.db.query("INSERT INTO marker VALUES ($1)", [id]);
    await queueRun(transaction);
  }

  /** What a session of its own sees, with the transaction that wrote each row. */
  async function seen(name = id) {
    const sql = `SELECT 'marker' AS what, xmin::text AS writer FROM marker WHERE id = $1
      UNION ALL SELECT status, xmin::text FROM dbos.workflow_status WHERE workflow_uuid = $1
      UNION ALL SELECT 'input', xmin::text FROM dbos.workflow_input WHERE workflow_uuid = $1`;
    return (await asAdmin(sql, databaseName, [name])).rows as { what: string; writer: string }[];
  }

  const seenNames = async (name = id) => (await seen(name)).map(({ what }) => what);

  /** End the session in the database, and wait until its client has noticed. */
  async function breakSession(db: Transaction["db"]) {
    const { rows } = await db.query("SELECT pg_backend_pid() AS pid");
    await asAdmin("SELECT pg_terminate_backend($1)", undefined, [(rows[0] as { pid: number }).pid]);
    await vi.waitFor(() => expect(db.query("SELECT 1")).rejects.toThrow("not queryable"), 10_000);
  }

  /** The database, with a pool whose session does `instead` when it is sent `statement`. */
  function replacing(statement: string, instead: (query: Query) => Promise<unknown>): TransactionDatabase {
    return {
      client: library.client,
      pool: {
        connect(lend) {
          pool.connect((error, session) => {
            if (session) {
              const query = session.query.bind(session) as Query;
              const replaced: Query = (text, ...given) => (text === statement ? instead(query) : query(text, ...given));
              Object.assign(session, { query: replaced });
            }
            lend(error, session);
          });
        },
      },
    };
  }

  /** What was thrown, whatever it is. */
  const thrownBy = (promise: Promise<unknown>) =>
    promise.then(
      () => "nothing was thrown",
      (thrown: unknown) => ({ thrown }),
    );

  const breaking = (query: Query) => breakSession({ query: query as Transaction["db"]["query"] });

  /** The error each session came back to the pool with. */
  function releases() {
    const errors: unknown[] = [];
    pool.on("release", error => errors.push(error));
    return errors;
  }

  /** Who listens to each session as it is lent, when the pool still does, and once it has come back, when it does again. */
  function listening() {
    const before: unknown[][] = [];
    const after: unknown[][] = [];
    pool.on("acquire", session => before.push(session.listeners("error")));
    pool.on("release", (_error, session) => after.push(session.listeners("error")));
    return { before, after };
  }

  it("is seen by another session only once it is committed, the run with what was written", async () => {
    const answer = await inTransaction(database(), async transaction => {
      await writeBoth(transaction);
      expect(await seenNames()).toEqual([]);
      return "answer";
    });
    expect(answer).toBe("answer");
    expect(await seenNames()).toEqual(["marker", "ENQUEUED", "input"]);
  });

  it("leaves neither when the work throws after both, and throws the same", async () => {
    const failure = new Error("The work failed");
    const failing = inTransaction(database(), async transaction => {
      await writeBoth(transaction);
      throw failure;
    });
    await expect(failing).rejects.toBe(failure);
    expect(await seenNames()).toEqual([]);
  });

  it("is on one session from its begin to its commit", async () => {
    const inside = await inTransaction(database(), async transaction => {
      const session = "SELECT pg_backend_pid() AS pid, pg_current_xact_id()::text AS writer";
      const first = (await transaction.db.query(session)).rows[0] as { pid: number; writer: string };
      await writeBoth(transaction);
      expect((await transaction.db.query(session)).rows).toEqual([first]);
      return first;
    });
    expect((await seen()).map(({ writer }) => writer)).toEqual([inside.writer, inside.writer, inside.writer]);
    expect(pool.totalCount).toBe(1);
    expect((await pool.query("SELECT pg_backend_pid() AS pid")).rows).toEqual([{ pid: inside.pid }]);
  });

  it.each(["commit", "rollback"])("gives its session back to the pool after a %s, fit for use", async end => {
    const errors = releases();
    const ended = inTransaction(database(), async transaction => {
      await writeBoth(transaction);
      if (end === "rollback") {
        throw new Error("The work failed");
      }
    });
    await ended.catch(() => undefined);
    expect({ total: pool.totalCount, idle: pool.idleCount, errors }).toEqual({
      total: 1,
      idle: 1,
      errors: [undefined],
    });
    const session = await pool.connect();
    const listeners = session.listenerCount("error");
    const { rows } = await session.query("SELECT now() = statement_timestamp() AS outside");
    session.release();
    expect({ listeners, rows }).toEqual({ listeners: 0, rows: [{ outside: true }] });
  });

  it("throws what the work threw when the rollback fails too, and gives the session back as broken", async () => {
    const errors = releases();
    const { before, after } = listening();
    const lent: PoolClient[] = [];
    pool.on("acquire", session => lent.push(session));
    const failure = new Error("The work failed");
    const failing = inTransaction(database(), async transaction => {
      await writeBoth(transaction);
      // Without one the loss of the session would end the process.
      expect(lent.map(session => session.listenerCount("error"))).toEqual([1]);
      await breakSession(transaction.db);
      throw failure;
    });
    await expect(failing).rejects.toBe(failure);
    expect(before).toEqual([[expect.any(Function)]]);
    expect(after).toEqual(before);
    expect(errors).toEqual([true]);
    expect(pool.totalCount).toBe(0);
    expect(await seenNames()).toEqual([]);
  });

  it.each([
    { when: "before", left: [] },
    { when: "after", left: ["marker", "ENQUEUED", "input"] },
  ] as const)("says that the outcome is unknown when the session is lost $when the commit", async ({ when, left }) => {
    const errors = releases();
    const work = vi.fn(writeBoth);
    const rejections: unknown[] = [];
    const losingCommit = replacing("COMMIT", async query => {
      if (when === "after") {
        await query("COMMIT");
      }
      await breaking(query);
      return query("COMMIT").catch((error: unknown) => {
        rejections.push(error);
        throw error;
      });
    });
    const failure: unknown = await inTransaction(losingCommit, work).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(UnknownCommitError);
    expect(rejections).toEqual([
      expect.objectContaining({ message: expect.stringContaining("not queryable") as string }),
    ]);
    expect((failure as UnknownCommitError).cause).toBe(rejections[0]);
    expect(work).toHaveBeenCalledTimes(1);
    expect(errors).toEqual([true]);
    expect(pool.totalCount).toBe(0);
    expect(await seenNames()).toEqual(left);
  });

  it("says that the outcome is unknown when the database refuses the commit, which it is sent once", async () => {
    const work = vi.fn(async (transaction: Transaction) => {
      await writeBoth(transaction);
      await transaction.db.query("INSERT INTO checked_late VALUES ($1), ($1)", [id]);
    });
    const sendCommit = vi.fn((query: Query) => query("COMMIT"));
    const failure: unknown = await inTransaction(replacing("COMMIT", sendCommit), work).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(UnknownCommitError);
    expect((failure as UnknownCommitError).cause).toMatchObject({ code: "23505" });
    expect(sendCommit).toHaveBeenCalledTimes(1);
    expect(work).toHaveBeenCalledTimes(1);
    expect(await seenNames()).toEqual([]);
  });

  it.each(["ROLLBACK", "COMMIT"])("never lends a session again whose %s failed, whatever it failed with", async end => {
    const failure = new Error("The work failed");
    const failing = inTransaction(replacing(end, vi.fn().mockRejectedValue(null)), async transaction => {
      await writeBoth(transaction);
      if (end === "ROLLBACK") {
        throw failure;
      }
    });
    const { thrown } = (await thrownBy(failing)) as { thrown: unknown };
    expect(pool.totalCount).toBe(0);
    const next = await pool.query("SELECT pg_current_xact_id_if_assigned() AS open");
    expect(next.rows).toEqual([{ open: null }]);
    expect(await seenNames()).toEqual([]);
    if (end === "ROLLBACK") {
      expect(thrown).toBe(failure);
    } else {
      expect(thrown).toBeInstanceOf(UnknownCommitError);
      expect((thrown as UnknownCommitError).cause).toBeNull();
    }
  });

  it("does no work when it cannot begin, and gives the session back as broken", async () => {
    const errors = releases();
    const work = vi.fn(writeBoth);
    const lost = replacing("BEGIN", async query => {
      await breaking(query);
      return query("BEGIN");
    });
    await expect(inTransaction(lost, work)).rejects.toThrow("not queryable");
    expect(errors).toEqual([true]);
    expect(pool.totalCount).toBe(0);
    expect(work).not.toHaveBeenCalled();
  });

  it("listens to a session from the moment it is lent", async () => {
    const { before } = listening();
    const listeners: unknown[][] = [];
    pool.on("acquire", session => {
      queueMicrotask(() => listeners.push(session.listeners("error")));
    });
    await inTransaction(database(), writeBoth);
    expect(listeners).toEqual([[expect.any(Function)]]);
    // The pool's own is another.
    expect(listeners).not.toEqual(before);
  });

  it("waits for every run that is being queued when the work fails, and leaves none", async () => {
    const queued: Promise<void>[] = [];
    const later = randomUUID();
    const enqueue = library.client.enqueueInTransaction.bind(library.client);
    const sending = vi
      .spyOn(library.client, "enqueueInTransaction")
      .mockImplementation(async (session, options, input) => {
        if (options.workflowID === later) {
          await queued[0];
          // Whatever only waited for the first has gone on by then.
          await setImmediate();
        }
        return enqueue(session, options, input);
      });
    onTestFinished(() => {
      sending.mockRestore();
    });
    const failing = inTransaction(database(), async transaction => {
      await transaction.db.query("INSERT INTO marker VALUES ($1)", [id]);
      queued.push(queueRun(transaction));
      queued.push(transaction.enqueue(runNamed(later), "input"));
      await Promise.all([...queued, Promise.reject(new Error("sibling"))]);
    });
    await expect(failing).rejects.toThrow("sibling");
    await Promise.all(queued);
    expect(await seenNames()).toEqual([]);
    expect(await seenNames(later)).toEqual([]);
  });

  it("commits a run that the work did not wait for", async () => {
    const queued: Promise<void>[] = [];
    await inTransaction(database(), async transaction => {
      await transaction.db.query("INSERT INTO marker VALUES ($1)", [id]);
      queued.push(queueRun(transaction));
    });
    await Promise.all(queued);
    const rows = await seen();
    expect(rows.map(({ what }) => what)).toEqual(["marker", "ENQUEUED", "input"]);
    expect(rows.map(({ writer }) => writer)).toEqual(Array(3).fill(rows[0]?.writer));
  });

  it("commits nothing when a run that the work did not wait for is refused", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    onTestFinished(() => {
      process.off("unhandledRejection", unhandled);
    });
    const options = await refusedOptions();
    const failing = inTransaction(database(), async transaction => {
      void transaction.enqueue(options, "second");
      await writeBoth(transaction);
      // Long enough for the refusal to come while the work goes on.
      await seenNames();
    });
    await expect(failing).rejects.toThrow(options.workflowID);
    expect(await seenNames()).toEqual([]);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("throws what the library refuses a run with, and commits nothing", async () => {
    const options = await refusedOptions();
    const refused = { name: "DBOSWorkflowIDInUseError", workflowID: options.workflowID };
    const thrownInWork: unknown[] = [];
    const failing = inTransaction(database(), async transaction => {
      await writeBoth(transaction);
      const refusal = transaction.enqueue(options, "second");
      thrownInWork.push(await thrownBy(refusal));
      await refusal;
    });
    await expect(failing).rejects.toMatchObject(refused);
    expect(thrownInWork).toMatchObject([{ thrown: refused }]);
    expect(await seenNames()).toEqual([]);
  });

  it("keeps the run that has the ID, and commits the rest, unless the options reject that", async () => {
    await library.client.enqueue(runNamed(id), "first");
    const committed = inTransaction(database(), async transaction => {
      await transaction.db.query("INSERT INTO marker VALUES ($1)", [id]);
      await transaction.enqueue(runNamed(id), "second");
    });
    await expect(committed).resolves.toBeUndefined();
    expect(await seenNames()).toEqual(["marker", "ENQUEUED", "input"]);
    const stored = await asAdmin("SELECT inputs FROM dbos.workflow_input WHERE workflow_uuid = $1", databaseName, [id]);
    expect(stored.rows).toEqual([{ inputs: expect.stringContaining("first") as string }]);
  });

  it.each(["a string", undefined])("throws %o when the work throws that", async value => {
    const failing = inTransaction(database(), vi.fn().mockRejectedValue(value));
    expect(await thrownBy(failing)).toStrictEqual({ thrown: value });
  });

  it("does not answer as if committed when the work went on after a statement had failed", async () => {
    const ended = inTransaction(database(), async transaction => {
      await writeBoth(transaction);
      await transaction.db.query("SELECT 1 / 0").catch(() => undefined);
    });
    await expect(ended).rejects.toThrow("The transaction was rolled back");
    expect(await seenNames()).toEqual([]);
    expect(pool.idleCount).toBe(1);
  });
});
