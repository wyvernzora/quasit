import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { codes } from "@quasit/core";

import {
  type CancellationResolution,
  cancellationTable,
  readCancellations,
  readPendingCancellations,
  requestCancellation,
  resolveCancellation,
} from "../../../src/store/cancellation/store.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { openPool, withPostgres } from "../../support/store/database.js";

const databaseTime = "SELECT extract(epoch FROM clock_timestamp())::double precision * 1000 AS now";
const insert = "INSERT INTO quasit_run_cancellation (run_id, actor, requested_at, resolution) VALUES ";

withPostgres("the cancellation intents of runs", url => {
  let pool: Pool;

  beforeAll(async () => {
    pool = openPool(url());
    await pool.query(cancellationTable);
    // Stands for the runs: the row of one is what a caller locks, and `ended` is what it sees of its end.
    await pool.query("CREATE TABLE observed_runs (run_id text PRIMARY KEY, ended text)");
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE quasit_run_cancellation, observed_runs");
    await pool.query("INSERT INTO observed_runs VALUES ('one'), ('two')");
  });

  afterAll(() => pool.end());

  /** A session in a transaction, which is rolled back if the test leaves it open. */
  async function begin(from = pool) {
    const session = await from.connect();
    onTestFinished(async () => {
      await session.query("ROLLBACK");
      session.release();
    });
    await session.query("BEGIN");
    return session;
  }

  /** Do `work` in a transaction of its own and commit it. */
  async function committed<T>(work: (session: PoolClient) => Promise<T>) {
    const session = await begin();
    const result = await work(session);
    await session.query("COMMIT");
    return result;
  }

  /** Lock the run and return how it ended, or null. */
  async function guard(session: Queryable, runId: string) {
    const { rows } = await session.query("SELECT ended FROM observed_runs WHERE run_id = $1 FOR UPDATE", [runId]);
    return (rows[0] as { ended: string | null }).ended;
  }

  /** Ask as a caller does that looks at the run first. */
  async function ask(session: Queryable, runId: string, actor: string) {
    const ended = (await guard(session, runId)) !== null;
    return requestCancellation(session, { runId, actor, ended });
  }

  async function end(session: Queryable, runId: string, status: string) {
    await guard(session, runId);
    await session.query("UPDATE observed_runs SET ended = $2 WHERE run_id = $1", [runId, status]);
  }

  const stored = async () => [...(await readCancellations(pool, ["one", "two"])).values()];

  const someoneWaits = () =>
    vi.waitFor(
      async () => {
        const waiting = "SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'";
        expect((await pool.query(waiting)).rowCount).toBe(1);
      },
      { timeout: 10_000 },
    );

  it("keeps the first of two requests that are made at once, also when either is repeated", async () => {
    const first = await begin();
    const second = await begin();
    const intent = await requestCancellation(first, { runId: "one", actor: "ada", ended: false });
    const rival = requestCancellation(second, { runId: "one", actor: "bob", ended: false });
    await someoneWaits();
    await first.query("COMMIT");
    expect(intent).toEqual({ runId: "one", actor: "ada", requestedAt: expect.any(Number) as number, resolution: null });
    expect(await rival).toEqual(intent);
    await second.query("COMMIT");
    expect(await committed(session => ask(session, "one", "bob"))).toEqual(intent);
    expect(await committed(session => ask(session, "one", "ada"))).toEqual(intent);
    expect(await stored()).toEqual([intent]);
  });

  it("takes the second of two requests that are made at once if the first is rolled back", async () => {
    const first = await begin();
    const second = await begin();
    await requestCancellation(first, { runId: "one", actor: "ada", ended: false });
    const rival = requestCancellation(second, { runId: "one", actor: "bob", ended: false });
    await someoneWaits();
    await first.query("ROLLBACK");
    expect(await rival).toMatchObject({ actor: "bob", resolution: null });
    await second.query("COMMIT");
    expect(await stored()).toEqual([await rival]);
  });

  it.each(["SUCCESS", "CANCELLED"])("records no request that finds the run ended as %s", async status => {
    const ending = await begin();
    const operator = await begin();
    await end(ending, "one", status);
    const asked = ask(operator, "one", "ada");
    await someoneWaits();
    await ending.query("COMMIT");
    expect(await asked).toBeUndefined();
    await operator.query("COMMIT");
    expect(await stored()).toEqual([]);
  });

  it("returns the intent of a run that has ended since as it is", async () => {
    const intent = await committed(session => ask(session, "one", "ada"));
    await committed(session => end(session, "one", "SUCCESS"));
    expect(await committed(session => ask(session, "one", "bob"))).toEqual(intent);
    expect(await stored()).toEqual([intent]);
  });

  it.each<[CancellationResolution, CancellationResolution]>([
    ["confirmed", "lost"],
    ["lost", "confirmed"],
  ])("leaves only what was committed to a restart, which resolves it as %s once", async (resolution, other) => {
    const abandoned = await begin();
    await ask(abandoned, "one", "ada");
    await abandoned.query("ROLLBACK");
    const intent = await committed(session => ask(session, "two", "ada"));

    const restarted = openPool(url());
    onTestFinished(() => restarted.end());
    await restarted.query(cancellationTable);
    expect(await readPendingCancellations(restarted, { limit: 10 })).toEqual([intent]);

    const resolved = { ...intent, resolution };
    expect(await committed(session => resolveCancellation(session, "two", resolution))).toEqual(resolved);
    expect(await committed(session => resolveCancellation(session, "two", other))).toEqual(resolved);
    expect(await committed(session => ask(session, "two", "bob"))).toEqual(resolved);
    expect(await stored()).toEqual([resolved]);
    expect(await readPendingCancellations(restarted, { limit: 10 })).toEqual([]);
  });

  it("keeps the first of two resolutions that are made at once", async () => {
    await committed(session => ask(session, "one", "ada"));
    const first = await begin();
    const second = await begin();
    await resolveCancellation(first, "one", "lost");
    const rival = resolveCancellation(second, "one", "confirmed");
    await someoneWaits();
    await first.query("COMMIT");
    expect(await rival).toMatchObject({ actor: "ada", resolution: "lost" });
  });

  it("tells runs apart, and leaves the run itself as it was", async () => {
    const one = await committed(session => ask(session, "one", "ada"));
    expect(await committed(session => resolveCancellation(session, "two", "confirmed"))).toBeUndefined();
    expect(await stored()).toEqual([one]);
    const two = await committed(session => ask(session, "two", "ada"));
    await committed(session => resolveCancellation(session, "one", "confirmed"));
    expect(await readPendingCancellations(pool, { limit: 10 })).toEqual([two]);
    expect((await pool.query("SELECT ended FROM observed_runs")).rows).toEqual([{ ended: null }, { ended: null }]);
  });

  it("takes the time of the request, not of its transaction, from the database's clock", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 0 });
    onTestFinished(() => void vi.useRealTimers());
    const session = await begin();
    const now = async () => ((await session.query(databaseTime)).rows[0] as { now: number }).now;
    await session.query("SELECT pg_sleep(0.05)");
    const earliest = Math.floor(await now());
    const intent = await requestCancellation(session, { runId: "one", actor: "ada", ended: false });
    expect(intent?.requestedAt).toBeGreaterThanOrEqual(earliest);
    expect(intent?.requestedAt).toBeLessThanOrEqual(await now());
    expect(intent?.requestedAt).toSatisfy(Number.isInteger);
  });

  it("reads the pending intents in pages, by the time of the request and then by the run", async () => {
    await pool.query(
      `${insert} ('a', 'x', 2, NULL), ('B', 'x', 2, NULL), ('z', 'x', 1, NULL), ('c', 'x', 2, 'lost'), ('0', 'x', 3, NULL)`,
    );
    // Without statistics Postgres walks the index of the pending intents, which is in order whatever is asked for.
    await pool.query("ANALYZE quasit_run_cancellation");
    const page = await readPendingCancellations(pool, { limit: 2 });
    expect(page.map(({ runId }) => runId)).toEqual(["z", "B"]);
    const next = await readPendingCancellations(pool, { limit: 2, after: { requestedAt: 2, runId: "B" } });
    expect(next.map(({ runId }) => runId)).toEqual(["a", "0"]);
    expect(await readPendingCancellations(pool, { limit: 2, after: { requestedAt: 3, runId: "0" } })).toEqual([]);
  });

  it("walks to the end over intents of one time, and reads each once", async () => {
    await pool.query(
      `${insert} ('d', 'x', 1, NULL), ('b', 'x', 1, NULL), ('e', 'x', 1, NULL), ('a', 'x', 1, NULL), ('c', 'x', 1, NULL)`,
    );
    const pages: string[][] = [];
    let after = { requestedAt: 0, runId: "" };
    // As many pages as the rows allow and the empty one after them, so that a walk without an end fails.
    for (let read = 0; read < 4; read++) {
      const page = await readPendingCancellations(pool, { limit: 2, after });
      pages.push(page.map(({ runId }) => runId));
      after = page.at(-1) ?? after;
    }
    expect(pages).toEqual([["a", "b"], ["c", "d"], ["e"], []]);
  });

  it("reads the intents of many runs in one statement, by run ID, and has none for a run without one", async () => {
    await pool.query(`${insert} ('one', 'x', 1, 'confirmed'), ('two', 'y', 2, NULL), ('not asked for', 'z', 3, NULL)`);
    const query = vi.fn((text: string, values?: unknown[]) => pool.query(text, values));
    const intents = await readCancellations({ query }, ["two", "unasked", "one"]);
    expect(intents).toEqual(
      new Map([
        ["one", { runId: "one", actor: "x", requestedAt: 1, resolution: "confirmed" }],
        ["two", { runId: "two", actor: "y", requestedAt: 2, resolution: null }],
      ]),
    );
    expect(query).toHaveBeenCalledTimes(1);
  });
});

it("refuses text that the database would not keep as it is, and asks nothing", async () => {
  const query = vi.fn(() => Promise.resolve({ rows: [], rowCount: 0 }));
  const refused = { code: codes.invalid };
  const request = { runId: "one", actor: "ada", ended: false };
  await expect(requestCancellation({ query }, { ...request, actor: "a\0" })).rejects.toMatchObject(refused);
  await expect(requestCancellation({ query }, { ...request, runId: "\ud800" })).rejects.toMatchObject(refused);
  await expect(resolveCancellation({ query }, "\ud800", "lost")).rejects.toMatchObject(refused);
  const after = { requestedAt: 1, runId: "\ud800" };
  await expect(readPendingCancellations({ query }, { limit: 1, after })).rejects.toMatchObject(refused);
  await expect(readCancellations({ query }, ["one", "\ud800"])).rejects.toMatchObject(refused);
  expect(await readCancellations({ query }, [])).toEqual(new Map());
  expect(query).not.toHaveBeenCalled();
});

it("fails as unavailable with a fixed message that does not quote the database", async () => {
  const failing: Queryable = { query: () => Promise.reject(new Error("refused by host")) };
  await expect(requestCancellation(failing, { runId: "one", actor: "ada", ended: false })).rejects.toMatchObject({
    code: codes.unavailable,
    message: "Database request failed",
  });
});
