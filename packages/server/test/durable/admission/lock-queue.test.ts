import { randomUUID } from "node:crypto";
import { setImmediate } from "node:timers/promises";

import type { Client } from "pg";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { inTransaction, type Transaction } from "../../../dist/durable/admission/transaction.js";
import type { DecisionScope } from "../../../dist/store/lock/decision.js";
import type { PostgresOptions, PostgresStores } from "../../../dist/store/open/postgres.js";
import { withPostgres } from "../../support/store/database.js";
import {
  decisions,
  expectUsable,
  holdLock,
  replace,
  runNamed,
  thrownBy,
  whole,
  writeBoth,
  writeMarker,
} from "../../support/durable/decisions.js";

withPostgres("the queue of the lock session", (url, databaseName) => {
  const { openStores, seenNames, takeOver, terminate } = decisions(url, databaseName);
  let opened: Awaited<ReturnType<typeof openStores>>;
  let id: string;

  beforeEach(async () => {
    // The database can take a moment to release the lock of a session that the test before gave up.
    opened = await takeOver();
    id = randomUUID();
  });

  afterEach(() => opened.stores.close());

  /** Open the stores again, with limits of the test's own. */
  async function reopen(options: PostgresOptions, parameters?: string) {
    await opened.stores.close();
    opened = await openStores(options, parameters);
    return opened;
  }

  /** A decision that has written a marker and queued a run, and waits. */
  async function heldDecision() {
    const written = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    const ended = inTransaction(opened.database, async transaction => {
      await writeBoth(transaction, id);
      written.resolve(undefined);
      await release.promise;
    });
    ended.catch(() => undefined);
    await written.promise;
    return { ended, release };
  }

  it("keeps a write that comes while a decision is held out of its rollback", async () => {
    const { lockedKeyValues } = opened.stores;
    const { ended, release } = await heldDecision();
    const writing = lockedKeyValues.set("kept", id, "value");
    release.reject(new Error("The work failed"));
    await expect(ended).rejects.toThrow("The work failed");
    await writing;
    expect(await lockedKeyValues.get("kept", id)).toEqual({ value: "value" });
    expect(await seenNames(id)).toEqual([]);
  });

  it("leaves no run that was being queued as the work threw", async () => {
    const queued: Promise<void>[] = [];
    const failing = inTransaction(opened.database, ({ enqueue }) => {
      queued.push(enqueue(runNamed(id), "input"));
      throw new Error("The work failed");
    });
    await expect(failing).rejects.toThrow("The work failed");
    await Promise.allSettled(queued);
    // Behind anything that was still being sent.
    await expectUsable(opened.stores);
    expect(await seenNames(id)).toEqual([]);
  });

  it("refuses a decision or a write that a decision would wait for, and lets others wait", async () => {
    const { decide, lockedKeyValues } = opened.stores;
    const entered = Promise.withResolvers<undefined>();
    const waiting = Promise.withResolvers<undefined>();
    const refusals = inTransaction(opened.database, async transaction => {
      entered.resolve(undefined);
      await waiting.promise;
      await writeBoth(transaction, id);
      return [await thrownBy(decide(vi.fn())), await thrownBy(lockedKeyValues.set("nested", id, 1))];
    });
    await entered.promise;
    const other = lockedKeyValues.set("other", id, 2);
    waiting.resolve(undefined);
    const refused = { thrown: { code: "invalid", message: expect.stringContaining("which it holds") as string } };
    expect(await refusals).toMatchObject([refused, refused]);
    await other;
    expect(await seenNames(id)).toEqual(whole);
    expect(await lockedKeyValues.get("nested", id)).toBeUndefined();
    expect(await lockedKeyValues.get("other", id)).toEqual({ value: 2 });
  });

  it("sends one statement at a time, whatever the work starts together", async () => {
    const { session, stores, database } = opened;
    const query = session.query.bind(session) as unknown as (...given: unknown[]) => Promise<unknown>;
    let active = 0;
    let most = 0;
    const counted = async (...given: unknown[]) => {
      active += 1;
      most = Math.max(most, active);
      try {
        return await query(...given);
      } finally {
        active -= 1;
      }
    };
    Object.assign(session, { query: counted });
    const second = randomUUID();
    const deciding = inTransaction(database, ({ db, enqueue }) =>
      Promise.all([
        writeMarker(db, id),
        enqueue(runNamed(id), "input"),
        writeMarker(db, second),
        enqueue(runNamed(second), "input"),
      ]),
    );
    await Promise.all([deciding, stores.lockedKeyValues.set("beside", id, 1), stores.runs.interruptUnfinished()]);
    expect(most).toBe(1);
    expect(await seenNames(id)).toEqual(whole);
    expect(await seenNames(second)).toEqual(whole);
  });

  it("refuses what is sent through a transaction that has ended", async () => {
    const escaped: Transaction[] = [];
    await inTransaction(opened.database, transaction => {
      escaped.push(transaction);
      return Promise.resolve();
    });
    const [transaction] = escaped as [Transaction];
    await expect(writeMarker(transaction.db, id)).rejects.toMatchObject({ code: "closed" });
    await expect(transaction.enqueue(runNamed(id), "input")).rejects.toMatchObject({ code: "closed" });
    expect(await seenNames(id)).toEqual([]);
  });

  it("closes only after the work it has, and refuses more", async () => {
    const { stores } = opened;
    const { ended, release } = await heldDecision();
    const later = randomUUID();
    const writes = ["first", "second"].map(key => stores.lockedKeyValues.set(later, key, 1));
    const closing = stores.close();
    const late = vi.fn();
    await expect(stores.decide(late)).rejects.toThrow("The database is closing");
    await expect(stores.lockedKeyValues.get("late", id)).rejects.toMatchObject({ code: "unavailable" });
    release.resolve(undefined);
    await Promise.all([ended, ...writes, closing]);
    expect(late).not.toHaveBeenCalled();
    expect(await seenNames(id)).toEqual(whole);
    opened = await openStores();
    expect(await opened.stores.keyValues.list(later, { limit: 5 })).toHaveLength(2);
  });

  it("reports a session that is lost while a close waits", async () => {
    const { stores, session } = opened;
    const { ended, release } = await heldDecision();
    const closing = stores.close();
    await terminate(session);
    await stores.lost;
    release.resolve(undefined);
    await expect(ended).rejects.toThrow("It is not known");
    await closing;
    expect(await seenNames(id)).toEqual([]);
  });

  it("keeps the session when the server cancels a statement", async () => {
    const { stores, session } = await reopen({ statementTimeoutMs: 1_000 });
    const failing = stores.decide(async ({ db }) => {
      await writeMarker(db, id);
      await db.query("SELECT pg_sleep(20)");
    });
    await expect(failing).rejects.toMatchObject({ code: "57014" });
    expect(session.connection.stream.destroyed).toBe(false);
    await expectUsable(stores);
    expect(await seenNames(id)).toEqual([]);
  });

  it("rolls back work that takes too long, and keeps the session", async () => {
    const { stores } = await reopen({ decisionTimeoutMs: 1_000 });
    const scopes: DecisionScope[] = [];
    const failing = stores.decide(async scope => {
      scopes.push(scope);
      await writeMarker(scope.db, id);
      await new Promise(() => undefined);
    });
    await expect(failing).rejects.toMatchObject({ code: "timeout", message: "The decision took too long" });
    await expect(scopes[0]?.db.query("SELECT 1")).rejects.toMatchObject({ code: "closed" });
    await expectUsable(stores);
    expect(await seenNames(id)).toEqual([]);
  });

  it("gives work four fifths of the time after which the server ends its idle session, unless told otherwise", async () => {
    const { stores } = await reopen({ statementTimeoutMs: 5_000, decisionTimeoutMs: undefined as never });
    const timers = vi.spyOn(globalThis, "setTimeout");
    onTestFinished(() => {
      timers.mockRestore();
    });
    const { rows } = await stores.decide(({ db }) => db.query("SHOW idle_in_transaction_session_timeout"));
    expect(rows).toEqual([{ idle_in_transaction_session_timeout: "5s" }]);
    expect(timers.mock.calls.map(([, delay]) => delay)).toContain(4_000);
  });

  it("throws what the work threw at once, also when what it had started outlasts the limit", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    onTestFinished(() => {
      process.off("unhandledRejection", unhandled);
    });
    const { stores } = await reopen({ decisionTimeoutMs: 300 });
    const failure = new Error("The work failed");
    const failing = stores.decide(({ db }) => {
      void db.query("SELECT pg_sleep(1)");
      throw failure;
    });
    await expect(failing).rejects.toBe(failure);
    expect(unhandled).not.toHaveBeenCalled();
    await expectUsable(stores);
  });

  it("refuses an operation that another of the same decision would wait for", { timeout: 10_000 }, async () => {
    const { stores } = opened;
    const refusals: unknown[] = [];
    const deciding = stores.decide(({ db, onSession }) =>
      onSession(async () => {
        refusals.push(await thrownBy(db.query("SELECT 1")), await thrownBy(onSession(vi.fn())));
      }),
    );
    const refused = { code: "invalid", message: expect.stringContaining("another operation") as string };
    // Although the operation caught it.
    await expect(deciding).rejects.toMatchObject(refused);
    expect(refusals).toMatchObject([{ thrown: refused }, { thrown: refused }]);
    await expectUsable(stores);
    await stores.close();
  });

  it.each([
    { what: "a write", wait: ({ lockedKeyValues }: PostgresStores) => lockedKeyValues.set("nested", "key", 1) },
    { what: "a read", wait: ({ lockedKeyValues }: PostgresStores) => lockedKeyValues.get("nested", "key") },
    { what: "a decision", wait: ({ decide }: PostgresStores) => decide(() => Promise.resolve()) },
  ])("refuses $what that an operation asks for after the work has settled", { timeout: 10_000 }, async ({ wait }) => {
    const { stores } = opened;
    const settled = Promise.withResolvers<undefined>();
    const deciding = stores.decide(({ onSession }) => {
      void onSession(async session => {
        await session.query("SELECT 1");
        await settled.promise;
        // Whatever follows the end of the work has been done by then.
        await setImmediate();
        await wait(stores);
      });
      settled.resolve(undefined);
      return Promise.resolve();
    });
    await expect(deciding).rejects.toMatchObject({
      code: "invalid",
      message: expect.stringContaining("which it holds") as string,
    });
    await expectUsable(stores);
    await stores.close();
  });

  it.each([
    { how: "ended by the server", lose: (session: Client) => terminate(session) },
    { how: "severed", lose: (session: Client) => session.connection.stream.destroy(new Error("severed")) },
  ])("reports a session that is $how under a write that a close waits for", async ({ lose }) => {
    const { stores, session } = opened;
    await stores.lockedKeyValues.set("held", id, 1);
    const { blocked, release } = await holdLock(url(), "SELECT FROM quasit_kv FOR UPDATE");
    onTestFinished(release);
    const writing = thrownBy(stores.lockedKeyValues.set("held", id, 2));
    await blocked();
    const closing = stores.close();
    await lose(session);
    await closing;
    expect(await Promise.race([stores.lost.then(() => "lost"), setImmediate("not lost")])).toBe("lost");
    expect(await writing).toMatchObject({ thrown: { message: "Lost the database lock" } });
  });

  it.each<{
    what: string;
    operation: (stores: PostgresStores, scope: DecisionScope, client: Client) => Promise<unknown>;
  }>([
    {
      what: "a read that it asks for from a callback of the driver",
      operation: ({ lockedKeyValues }, _, client) =>
        new Promise((resolve, reject) => {
          client.query("SELECT 1", () => void lockedKeyValues.get("nested", "key").then(resolve, reject));
        }),
    },
    {
      what: "another of its decision that it asks for from a callback of the driver",
      operation: (_, { db }, client) =>
        new Promise((resolve, reject) => {
          client.query("SELECT 1", () => void db.query("SELECT 2").then(resolve, reject));
        }),
    },
    { what: "a close", operation: stores => stores.close() },
    { what: "what never comes, and that the work does not", operation: () => new Promise(() => undefined) },
  ])("gives up a session on which an operation waits for $what", { timeout: 10_000 }, async ({ what, operation }) => {
    // The database would end the session only long after the test.
    const { stores } = await reopen({ decisionTimeoutMs: 300 }, "?query_timeout=2000");
    const deciding = stores.decide(async scope => {
      const operating = scope.onSession(client => operation(stores, scope, client));
      if (!what.includes("the work does not")) {
        await operating;
      }
    });
    await expect(deciding).rejects.toMatchObject({ code: "timeout" });
    await stores.lost;
    await expect(stores.lockedKeyValues.set("later", id, 1)).rejects.toThrow("Lost the database lock");
    await stores.close();
  });

  it("keeps the session when the server cancels a statement that outlasts the limit and that nothing waits for", async () => {
    const { stores } = await reopen({ statementTimeoutMs: 1_000, decisionTimeoutMs: 300 }, "?query_timeout=20000");
    const deciding = stores.decide(({ db }) => {
      void db.query("SELECT pg_sleep(20)").catch(() => undefined);
      return Promise.resolve();
    });
    await expect(deciding).rejects.toMatchObject({ code: "timeout" });
    await expectUsable(stores);
  });

  it("commits nothing when the work returns and what it started outlasts the limit", async () => {
    const { stores } = await reopen({ decisionTimeoutMs: 300 });
    const deciding = stores.decide(async ({ db }) => {
      await writeMarker(db, id);
      void db.query("SELECT pg_sleep(1)");
    });
    await expect(deciding).rejects.toMatchObject({ code: "timeout" });
    expect(await seenNames(id)).toEqual([]);
  });

  it("throws the failure of an operation that the work caught, also when the work then takes too long", async () => {
    const { stores } = await reopen({ decisionTimeoutMs: 300 });
    const deciding = stores.decide(async ({ db }) => {
      await thrownBy(db.query("SELECT 1 / 0"));
      await new Promise(() => undefined);
    });
    await expect(deciding).rejects.toMatchObject({ code: "22012" });
  });

  it("takes a new decision from work whose own has ended", async () => {
    const { stores } = await reopen({ decisionTimeoutMs: 300 });
    const ended = Promise.withResolvers<undefined>();
    const again = Promise.withResolvers<string>();
    const deciding = stores.decide(async () => {
      await ended.promise;
      again.resolve(stores.decide(() => Promise.resolve("decided")));
    });
    await expect(deciding).rejects.toMatchObject({ code: "timeout" });
    ended.resolve(undefined);
    expect(await again.promise).toBe("decided");
  });

  it("does not send what waited behind an operation that failed", async () => {
    const { stores, session } = opened;
    const sent = vi.spyOn(session, "query");
    const deciding = stores.decide(async ({ db }) => {
      void db.query("SELECT 1 / 0");
      await writeMarker(db, id);
    });
    await expect(deciding).rejects.toMatchObject({ code: "22012" });
    expect(sent.mock.calls.map(([text]) => text as unknown)).toEqual(["BEGIN", "SELECT 1 / 0", "ROLLBACK"]);
  });

  it("reports a write that is not answered as a loss, and sends nothing that waited behind it", async () => {
    const { stores, session } = await reopen({ statementTimeoutMs: 1_000 });
    const waiting = vi.fn();
    session.connection.stream.pause();
    const writing = thrownBy(stores.lockedKeyValues.set("unanswered", id, 1));
    // The store of the entries sends the write a little after the call.
    await setImmediate();
    const next = thrownBy(stores.decide(waiting));
    const lost = { thrown: { code: "unavailable", message: "Lost the database lock" } };
    expect(await writing).toMatchObject(lost);
    expect(session.connection.stream.destroyed).toBe(true);
    await stores.lost;
    expect(await next).toMatchObject(lost);
    expect(waiting).not.toHaveBeenCalled();
  });

  it("gives up a session on which a statement was not answered, with all that waited for it", async () => {
    const { stores, session } = opened;
    replace(session, "SELECT 'unanswered'", vi.fn().mockRejectedValue(new Error("Query read timeout")));
    const failing = stores.decide(async ({ db }) => {
      await writeMarker(db, id);
      await db.query("SELECT 'unanswered'").catch(() => undefined);
    });
    const waiting = vi.fn();
    const next = thrownBy(stores.decide(waiting));
    await expect(failing).rejects.toThrow("Query read timeout");
    await stores.lost;
    expect(await next).toMatchObject({ thrown: { message: "Lost the database lock" } });
    expect(waiting).not.toHaveBeenCalled();
  });
});
