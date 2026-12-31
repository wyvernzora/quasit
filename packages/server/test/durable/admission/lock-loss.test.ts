import { randomUUID } from "node:crypto";

import type { Client } from "pg";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { inTransaction, type Transaction } from "../../../dist/durable/admission/transaction.js";
import { UnknownCommitError } from "../../../dist/store/lock/decision.js";
import { withPostgres } from "../../support/store/database.js";
import {
  decisions,
  holdLock,
  processOf,
  replace,
  runNamed,
  thrownBy,
  whole,
  writeBoth,
  writeMarker,
} from "../../support/durable/decisions.js";

withPostgres("a decision whose session is lost", (url, databaseName) => {
  const { openStores, takeOver, seenNames, terminate } = decisions(url, databaseName);
  let opened: Awaited<ReturnType<typeof openStores>>;
  let id: string;

  beforeEach(() => {
    id = randomUUID();
  });

  afterEach(() => opened.stores.close());

  /** End the session while the last statement of an enqueue is under way, which waits for a lock. */
  async function endInside(session: Client, enqueue: () => Promise<void>) {
    const { blocked, release } = await holdLock(url(), "LOCK TABLE dbos.workflow_input IN ACCESS EXCLUSIVE MODE");
    const enqueuing = enqueue();
    try {
      await blocked();
      await terminate(session);
    } finally {
      await release();
    }
    await enqueuing;
  }

  /** What may be stored once a decision has come out so. */
  function possibleAfter(outcome: Awaited<ReturnType<typeof thrownBy>>) {
    if (typeof outcome === "string") {
      return [whole];
    }
    return outcome.thrown instanceof UnknownCommitError ? [[], whole] : [[]];
  }

  it("is unknown when the answer to its commit never comes, and nothing more is decided on the session", async () => {
    opened = await openStores({ statementTimeoutMs: 1_000, decisionTimeoutMs: 20_000 });
    const { stores, session, database } = opened;
    const { stream } = session.connection;
    replace(session, "COMMIT", async query => {
      stream.pause();
      try {
        return await query("COMMIT");
      } finally {
        // From here on the session would answer again.
        stream.resume();
      }
    });
    const events: string[] = [];
    session.on("error", () => events.push("error")).on("end", () => events.push("end"));
    const work = vi.fn((transaction: Transaction) => writeBoth(transaction, id));
    const deciding = thrownBy(inTransaction(database, work)).then(outcome => ({
      outcome,
      events: [...events],
      destroyed: stream.destroyed,
    }));
    const successor = vi.fn((transaction: Transaction) => writeMarker(transaction.db, `${id} successor`));
    const succeeding = thrownBy(inTransaction(database, successor));
    const { outcome, ...atOnce } = await deciding;
    expect((outcome as { thrown: unknown }).thrown).toBeInstanceOf(UnknownCommitError);
    expect(outcome).toMatchObject({ thrown: { cause: { message: "Query read timeout" } } });
    expect(atOnce).toEqual({ events: [], destroyed: true });
    expect(await succeeding).toMatchObject({ thrown: { message: "Lost the database lock" } });
    await stores.lost;
    expect(successor).not.toHaveBeenCalled();
    expect(work).toHaveBeenCalledTimes(1);
    const next = await takeOver();
    onTestFinished(() => next.stores.close());
    expect(await seenNames(id)).toEqual(whole);
    expect(await seenNames(`${id} successor`)).toEqual([]);
  });

  it("leaves no write to a later commit when its rollback is not confirmed", async () => {
    opened = await openStores();
    const { stores, session, database } = opened;
    // As the driver gives up a statement that it has not sent yet.
    replace(session, "ROLLBACK", vi.fn().mockRejectedValue(new Error("Query read timeout")));
    const failure = new Error("The work failed");
    const failing = inTransaction(database, async transaction => {
      await writeBoth(transaction, id);
      throw failure;
    });
    const later = thrownBy(stores.decide(({ db }) => writeMarker(db, `${id} later`)));
    await expect(failing).rejects.toBe(failure);
    const outcome = await later;
    expect(await seenNames(id)).toEqual([]);
    expect(outcome).toMatchObject({ thrown: { message: "Lost the database lock" } });
    await stores.lost;
    const next = await takeOver();
    onTestFinished(() => next.stores.close());
    expect(await seenNames(id)).toEqual([]);
    expect(await seenNames(`${id} later`)).toEqual([]);
  });

  it.each(["before the enqueue", "inside the enqueue", "after the enqueue", "during the commit"])(
    "is whole or absent for the next owner from its first read, when lost %s",
    async when => {
      opened = await openStores();
      const { session, database } = opened;
      if (when === "during the commit") {
        replace(session, "COMMIT", query => Promise.all([query("COMMIT"), terminate(session)]).then(([done]) => done));
      }
      const work = vi.fn(async ({ db, enqueue }: Transaction) => {
        await writeMarker(db, id);
        if (when === "before the enqueue") {
          await terminate(session);
        }
        await (when === "inside the enqueue"
          ? endInside(session, () => enqueue(runNamed(id), "input"))
          : enqueue(runNamed(id), "input"));
        if (when === "after the enqueue") {
          await terminate(session);
        }
      });
      const deciding = thrownBy(inTransaction(database, work));
      const next = await opened.stores.lost.then(takeOver);
      onTestFinished(() => next.stores.close());
      const first = await seenNames(id);
      const outcome = await deciding;
      expect(await seenNames(id)).toEqual(first);
      expect(possibleAfter(outcome)).toContainEqual(first);
      if (when !== "during the commit") {
        expect(first).toEqual([]);
        expect(outcome).toMatchObject({ thrown: expect.any(Error) as Error });
      }
      if (when === "inside the enqueue") {
        expect(outcome).toMatchObject({ thrown: { code: "57P01" } });
      }
      expect(work).toHaveBeenCalledTimes(1);
    },
  );

  it("is not committed when the server ends the session as idle", async () => {
    opened = await openStores({ statementTimeoutMs: 1_000, decisionTimeoutMs: 20_000 });
    const { stores, database } = opened;
    const before = await stores.decide(({ db }) => processOf(db));
    const deciding = inTransaction(database, async transaction => {
      await writeBoth(transaction, id);
      await stores.lost;
    });
    await expect(deciding).rejects.toBeInstanceOf(UnknownCommitError);
    const next = await takeOver();
    onTestFinished(() => next.stores.close());
    expect(await next.stores.decide(({ db }) => processOf(db))).not.toBe(before);
    expect(await seenNames(id)).toEqual([]);
  });
});
