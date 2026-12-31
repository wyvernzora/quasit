import { randomUUID } from "node:crypto";
import { setImmediate } from "node:timers/promises";

import { afterEach, beforeAll, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { inTransaction, type Transaction } from "../../../dist/durable/admission/transaction.js";
import { UnknownCommitError } from "../../../dist/store/lock/decision.js";
import { asAdmin, withPostgres } from "../../support/store/database.js";
import {
  decisions,
  expectUsable,
  processOf,
  type Query,
  replace,
  runNamed,
  thrownBy,
  whole,
  writeBoth,
  writeMarker,
} from "../../support/durable/decisions.js";

withPostgres("a transaction that queues a run", (url, databaseName) => {
  const { library, openStores, takeOver, seen, seenNames, terminate } = decisions(url, databaseName);
  let opened: Awaited<ReturnType<typeof openStores>>;
  let id: string;

  beforeAll(async () => {
    await asAdmin("CREATE TABLE checked_late (id text UNIQUE DEFERRABLE INITIALLY DEFERRED)", databaseName);
  });

  beforeEach(async () => {
    opened = await openStores();
    id = randomUUID();
  });

  afterEach(() => opened.stores.close());

  const queueRun = (transaction: Transaction) => transaction.enqueue(runNamed(id), "input");
  const work = (transaction: Transaction) => writeBoth(transaction, id);

  /** Options that the library refuses to queue a run with, since another run has the ID. */
  async function refusedOptions() {
    const taken = runNamed(randomUUID());
    await library().enqueue(taken, "first");
    return taken;
  }

  /** End the session in the database, and wait until the server has noticed. */
  async function breakSession() {
    await terminate(opened.session);
    await opened.stores.lost;
  }

  /** A server that has lost the lock decides nothing more, and the next one can take it. */
  async function expectLost() {
    // By now, and not only once the database ends a session that is idle in its transaction.
    expect(opened.session.connection.stream.destroyed).toBe(true);
    await opened.stores.lost;
    const later = vi.fn();
    await expect(opened.stores.decide(later)).rejects.toThrow("Lost the database lock");
    expect(later).not.toHaveBeenCalled();
    const next = await takeOver();
    await next.stores.close();
  }

  it("is seen by another session only once it is committed, the run with what was written", async () => {
    const answer = await inTransaction(opened.database, async transaction => {
      await work(transaction);
      expect(await seenNames(id)).toEqual([]);
      return "answer";
    });
    expect(answer).toBe("answer");
    expect(await seenNames(id)).toEqual(whole);
  });

  it("leaves neither when the work throws after both, and throws the same", async () => {
    const failure = new Error("The work failed");
    const failing = inTransaction(opened.database, async transaction => {
      await work(transaction);
      throw failure;
    });
    await expect(failing).rejects.toBe(failure);
    expect(await seenNames(id)).toEqual([]);
  });

  it("is on the session that holds the lock from its begin to its commit", async () => {
    const writer = await inTransaction(opened.database, async transaction => {
      const session = "SELECT pg_backend_pid() AS pid, pg_current_xact_id()::text AS writer";
      const first = (await transaction.db.query(session)).rows[0] as { pid: number; writer: string };
      await work(transaction);
      expect((await transaction.db.query(session)).rows).toEqual([first]);
      const holder = `SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND granted
        AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
      expect((await asAdmin(holder, databaseName)).rows).toEqual([{ pid: first.pid }]);
      return first.writer;
    });
    expect((await seen(id)).map(row => row.writer)).toEqual([writer, writer, writer]);
  });

  it.each([
    { end: "commit", left: whole },
    { end: "rollback", left: [] },
  ])("leaves the session fit for use after a $end", async ({ end, left }) => {
    const before = await opened.stores.decide(({ db }) => processOf(db));
    const ended = inTransaction(opened.database, async transaction => {
      await work(transaction);
      if (end === "rollback") {
        throw new Error("The work failed");
      }
    });
    await ended.catch(() => undefined);
    expect(await seenNames(id)).toEqual(left);
    await expectUsable(opened.stores);
    expect(await opened.stores.decide(({ db }) => processOf(db))).toBe(before);
  });

  it("throws what the work threw when the rollback fails too, and gives the session up", async () => {
    const failure = new Error("The work failed");
    const failing = inTransaction(opened.database, async transaction => {
      await work(transaction);
      await breakSession();
      throw failure;
    });
    await expect(failing).rejects.toBe(failure);
    await expectLost();
    expect(await seenNames(id)).toEqual([]);
  });

  it.each([
    { when: "before", left: [] },
    { when: "after", left: whole },
  ])("says that the outcome is unknown when the session is lost $when the commit", async ({ when, left }) => {
    const called = vi.fn(work);
    const rejections: unknown[] = [];
    replace(opened.session, "COMMIT", async query => {
      if (when === "after") {
        await query("COMMIT");
      }
      await breakSession();
      return query("COMMIT").catch((error: unknown) => {
        rejections.push(error);
        throw error;
      });
    });
    const { thrown } = (await thrownBy(inTransaction(opened.database, called))) as { thrown: Error };
    expect(thrown).toBeInstanceOf(UnknownCommitError);
    expect(rejections).toEqual([
      expect.objectContaining({ message: expect.stringContaining("not queryable") as string }),
    ]);
    expect(thrown.cause).toBe(rejections[0]);
    expect(called).toHaveBeenCalledTimes(1);
    await expectLost();
    expect(await seenNames(id)).toEqual(left);
  });

  it("says that the outcome is unknown when the database refuses the commit, which it is sent once", async () => {
    const called = vi.fn(async (transaction: Transaction) => {
      await work(transaction);
      await transaction.db.query("INSERT INTO checked_late VALUES ($1), ($1)", [id]);
    });
    const sendCommit = vi.fn((query: Query) => query("COMMIT"));
    replace(opened.session, "COMMIT", sendCommit);
    const { thrown } = (await thrownBy(inTransaction(opened.database, called))) as { thrown: Error };
    expect(thrown).toBeInstanceOf(UnknownCommitError);
    expect(thrown.cause).toMatchObject({ code: "23505" });
    expect(sendCommit).toHaveBeenCalledTimes(1);
    expect(called).toHaveBeenCalledTimes(1);
    await expectLost();
    expect(await seenNames(id)).toEqual([]);
  });

  it.each(["ROLLBACK", "COMMIT"])("gives up a session whose %s failed, whatever it failed with", async end => {
    const failure = new Error("The work failed");
    replace(opened.session, end, vi.fn().mockRejectedValue(null));
    const failing = inTransaction(opened.database, async transaction => {
      await work(transaction);
      if (end === "ROLLBACK") {
        throw failure;
      }
    });
    const { thrown } = (await thrownBy(failing)) as { thrown: unknown };
    await expectLost();
    expect(await seenNames(id)).toEqual([]);
    if (end === "ROLLBACK") {
      expect(thrown).toBe(failure);
    } else {
      expect(thrown).toBeInstanceOf(UnknownCommitError);
      expect((thrown as UnknownCommitError).cause).toBeNull();
    }
  });

  it("does no work when it cannot begin, and gives the session up", async () => {
    const called = vi.fn(work);
    replace(opened.session, "BEGIN", vi.fn().mockRejectedValue(new Error("not begun")));
    await expect(inTransaction(opened.database, called)).rejects.toThrow("not begun");
    expect(called).not.toHaveBeenCalled();
    await expectLost();
  });

  it("waits for every run that is being queued when the work fails, and leaves none", async () => {
    const queued: Promise<void>[] = [];
    const later = randomUUID();
    const enqueue = library().enqueueInTransaction.bind(library());
    const sending = vi.spyOn(library(), "enqueueInTransaction").mockImplementation(async (session, options, input) => {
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
    const failing = inTransaction(opened.database, async transaction => {
      await writeMarker(transaction.db, id);
      queued.push(queueRun(transaction));
      queued.push(transaction.enqueue(runNamed(later), "input"));
      await Promise.all([...queued, Promise.reject(new Error("sibling"))]);
    });
    await expect(failing).rejects.toThrow("sibling");
    await Promise.all(queued);
    expect(await seenNames(id)).toEqual([]);
    expect(await seenNames(later)).toEqual([]);
  });

  it("commits a run that the work did not wait for", async () => {
    const queued: Promise<void>[] = [];
    await inTransaction(opened.database, async transaction => {
      await writeMarker(transaction.db, id);
      queued.push(queueRun(transaction));
    });
    await Promise.all(queued);
    const rows = await seen(id);
    expect(rows.map(({ what }) => what)).toEqual(whole);
    expect(rows.map(({ writer }) => writer)).toEqual(Array(3).fill(rows[0]?.writer));
  });

  it("commits nothing when a run that the work did not wait for is refused", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    onTestFinished(() => {
      process.off("unhandledRejection", unhandled);
    });
    const options = await refusedOptions();
    const failing = inTransaction(opened.database, async transaction => {
      await work(transaction);
      void transaction.enqueue(options, "second");
      // Long enough for the refusal to come while the work goes on.
      await seenNames(id);
    });
    await expect(failing).rejects.toThrow(options.workflowID);
    expect(await seenNames(id)).toEqual([]);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("throws what the library refuses a run with, and commits nothing", async () => {
    const options = await refusedOptions();
    const thrownInWork: unknown[] = [];
    const failing = inTransaction(opened.database, async transaction => {
      await work(transaction);
      const refusal = transaction.enqueue(options, "second");
      thrownInWork.push(await thrownBy(refusal));
      await refusal;
    });
    const { thrown } = (await thrownBy(failing)) as { thrown: unknown };
    expect(thrown).toMatchObject({ name: "DBOSWorkflowIDInUseError", workflowID: options.workflowID });
    expect(thrownInWork).toEqual([{ thrown }]);
    expect(await seenNames(id)).toEqual([]);
  });

  it("commits nothing when the work catches the refusal of a run, whose ID is free again", async () => {
    const options = await refusedOptions();
    const failing = inTransaction(opened.database, async transaction => {
      await work(transaction);
      // Not a policy that a caller can choose, also not one without types.
      await thrownBy(transaction.enqueue({ ...options, ...{ workflowIDReusePolicy: "return-existing" } }, "second"));
      return "caught";
    });
    await expect(failing).rejects.toMatchObject({ name: "DBOSWorkflowIDInUseError" });
    expect(await seenNames(id)).toEqual([]);
    const input = "SELECT inputs FROM dbos.workflow_input WHERE workflow_uuid = $1";
    const stored = await asAdmin(input, databaseName, [options.workflowID]);
    expect(stored.rows).toEqual([{ inputs: expect.stringContaining("first") as string }]);
    await inTransaction(opened.database, work);
    expect(await seenNames(id)).toEqual(whole);
  });

  it.each(["a string", undefined])("throws %o when the work throws that", async value => {
    const failing = inTransaction(opened.database, vi.fn().mockRejectedValue(value));
    expect(await thrownBy(failing)).toStrictEqual({ thrown: value });
  });

  it("does not answer as if committed when the work went on after a statement had failed", async () => {
    const ended = inTransaction(opened.database, async transaction => {
      await work(transaction);
      await transaction.db.query("SELECT 1 / 0").catch(() => undefined);
    });
    await expect(ended).rejects.toMatchObject({ code: "22012" });
    expect(await seenNames(id)).toEqual([]);
    await expectUsable(opened.stores);
  });

  it("does not answer as if committed when the database rolls back instead", async () => {
    const sending = vi.spyOn(library(), "enqueueInTransaction").mockImplementation(async session => {
      await session.query("SELECT 1 / 0").catch(() => undefined);
      return undefined as never;
    });
    onTestFinished(() => {
      sending.mockRestore();
    });
    await expect(inTransaction(opened.database, work)).rejects.toThrow("The transaction was rolled back");
    expect(await seenNames(id)).toEqual([]);
    await expectUsable(opened.stores);
  });
});
