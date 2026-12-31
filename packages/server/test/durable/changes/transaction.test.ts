import { Pool, type PoolClient } from "pg";
import { expect, it, onTestFinished, vi } from "vitest";

import { changeOnce, type Guarding } from "../../../src/durable/changes/transaction.js";
import { UnknownCommitError } from "../../../src/store/lock/decision.js";
import { asAdmin, databaseUrl, withPostgres } from "../../support/store/database.js";

const stopped = new Error("stopped by the test");

withPostgres("the transaction of a change", (_, database) => {
  /** One session at most, so that a second change gets that of the first. */
  function onePool() {
    const pool = new Pool({ connectionString: databaseUrl(database), max: 1 });
    onTestFinished(() => pool.end());
    return pool;
  }

  const guarding = <Result>(work: Guarding<Result>["work"], signal = new AbortController().signal) => ({
    signal,
    refuse: () => undefined,
    work,
  });

  const isMade = async (table: string) =>
    (await asAdmin("SELECT FROM pg_tables WHERE tablename = $1", database, [table])).rowCount !== 0;

  it("is not begun when the wait for a session is stopped, and the session goes to the next", async () => {
    const pool = onePool();
    const busy = await pool.connect();
    const stopping = new AbortController();
    const work = vi.fn(() => Promise.resolve("changed"));
    const change = changeOnce(pool, guarding(work, stopping.signal));
    stopping.abort(stopped);
    await expect(change).rejects.toBe(stopped);
    const next = changeOnce(
      pool,
      guarding(() => Promise.resolve("next")),
    );
    busy.release();
    await expect(next).resolves.toBe("next");
    expect(work).not.toHaveBeenCalled();
  });

  it("is over at once when it is stopped as a statement runs, or as its work does something else", async () => {
    const pool = onePool();
    for (const [nth, wait] of [
      (db: { query: PoolClient["query"] }) => db.query("SELECT pg_sleep(20)"),
      () => undefined,
    ].entries()) {
      const stopping = new AbortController();
      const work: Guarding<unknown>["work"] = async db => {
        await db.query(`CREATE TABLE made_${String(nth)} ()`);
        setImmediate(() => {
          stopping.abort(stopped);
        });
        await wait(db as never);
        await new Promise(setImmediate);
        await new Promise(setImmediate);
        return db.query("SELECT");
      };
      await expect(changeOnce(pool, guarding(work, stopping.signal))).rejects.toBe(stopped);
      expect(await isMade(`made_${String(nth)}`)).toBe(false);
    }
  });

  it("fails as rolled back when a statement had failed that the work ignored, and its session is not used again", async () => {
    const pool = onePool();
    const work: Guarding<string>["work"] = async db => {
      await db.query("CREATE TABLE ignored ()");
      await db.query("SELECT 1 / 0").catch(() => undefined);
      return "changed";
    };
    await expect(changeOnce(pool, guarding(work))).rejects.toThrow("The change was rolled back");
    expect(await isMade("ignored")).toBe(false);
    expect(pool.totalCount).toBe(0);
  });

  it("does not know of a commit whose session ends as it is sent", async () => {
    const pool = onePool();
    const work: Guarding<string>["work"] = async db => {
      const { rows } = await db.query("SELECT pg_backend_pid() AS pid");
      await asAdmin("SELECT pg_terminate_backend($1)", undefined, [(rows[0] as { pid: number }).pid]);
      return "changed";
    };
    await expect(changeOnce(pool, guarding(work))).rejects.toThrow(UnknownCommitError);
  });
});
