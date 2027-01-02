import { DBOSJSON } from "@dbos-inc/dbos-sdk/internal/serialization";
import { createSystemDatabase } from "@dbos-inc/dbos-sdk/internal/system_database";
import { GlobalLogger } from "@dbos-inc/dbos-sdk/internal/telemetry/logs";
import type { PoolClient } from "pg";
import { expect, it, onTestFinished } from "vitest";

import { postgresInterruptionStore } from "../../../dist/store/interruptions/store.js";
import { lockWaiters } from "../../support/durable/cancelling.ts";
import { durableProcess } from "../../support/durable/child.ts";
import { holdLock } from "../../support/durable/lock.ts";
import { executed, hold, release, storedRun } from "../../support/durable/recorded.ts";
import { asAdmin, databaseUrl, openPool, randomName } from "../../support/store/database.js";

import { first } from "./marking.ts";

const patience = { timeout: 15_000, interval: 20 };
/** Looks for work seldom, so that it is in no transaction when it is paused. */
const launch = { bodyFrom: new URL("./marking.ts", import.meta.url).href, pollingIntervalMs: 1_000 };

/** A process on a database of its own, whose runs mark themselves as their input says. */
async function marking() {
  const database = randomName("quasit_test");
  const server = durableProcess();
  await server.ask("open", database, launch);
  await server.ask("ready");
  return { database, server };
}

type Marking = Awaited<ReturnType<typeof marking>>;

const markOf = (database: string, id: string) =>
  postgresInterruptionStore({ query: (text, values) => asAdmin(text, database, values) }).read(id);

/** What the run's marks came to. */
async function outcomeOf({ database, server }: Marking, input: string) {
  await server.ask("start", input, { input });
  await server.ask("result", input);
  return JSON.parse((await executed(database, input))[1] ?? "") as unknown;
}

/** Whether a mark waits for a lock, before it looks at its run or for the run's row. */
async function isWaiting(database: string) {
  const blocked = `SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'
    AND (query = 'SELECT FROM quasit_run_interruption' OR query LIKE '%owner_xid AS claim%FOR NO KEY UPDATE')`;
  return (await asAdmin(blocked, database)).rowCount === 1;
}

/** A run whose mark has a session and waits, before it has looked at the run's owner. */
async function beforeLook({ database, server }: Marking) {
  const unlock = await holdLock(database, "BEGIN; LOCK TABLE quasit_run_interruption");
  await server.ask("start", "one", { input: "once" });
  await expect.poll(() => isWaiting(database), patience).toBe(true);
  return unlock;
}

it("an execution that is replaced right before it marks its run leaves no mark", async () => {
  const taken = await marking();
  const { database, server: old } = taken;
  const unlock = await beforeLook(taken);
  const before = await storedRun(database, "one");
  old.pause();
  await hold(database, "one");
  const next = durableProcess();
  await next.ask("reopen", database, launch);
  await next.ask("ready");
  await expect.poll(() => executed(database, "one"), patience).toEqual(["begun", "taken over"]);
  const after = await storedRun(database, "one");
  expect(after).toMatchObject({ status: "PENDING", executor_id: before?.executor_id });
  expect([before?.owner_xid, after?.owner_xid]).toEqual([expect.any(String), expect.any(String)]);
  expect(after?.owner_xid).not.toBe(before?.owner_xid);
  await unlock();
  old.resume();
  await expect.poll(async () => (await executed(database, "one")).length, patience).toBe(3);
  expect(await markOf(database, "one")).toBeUndefined();
  expect((await executed(database, "one"))[2]).toContain("Workflow one is no longer owned by this execution");
  await release(database, "one");
  await next.ask("result", "one");
});

it("a run that is cancelled right before it is marked has no mark and ends as cancelled", async () => {
  const cancelled = await marking();
  const { database, server } = cancelled;
  const unlock = await beforeLook(cancelled);
  await server.ask("cancel", "one");
  expect(await storedRun(database, "one")).toMatchObject({ status: "CANCELLED", owner_xid: null });
  await unlock();
  await expect.poll(async () => (await executed(database, "one")).length, patience).toBe(2);
  expect(await markOf(database, "one")).toBeUndefined();
  expect((await executed(database, "one"))[1]).toContain("Workflow one has been cancelled");
});

it("the run stays locked until its mark is written", async () => {
  const { database, server } = await marking();
  // It lets the mark look, and not write.
  const unlock = await holdLock(database, "BEGIN; LOCK TABLE quasit_run_interruption IN SHARE MODE");
  await server.ask("start", "one", { input: "once" });
  await lockWaiters(database, 1);
  const free = await asAdmin(
    "SELECT FROM dbos.workflow_status WHERE workflow_uuid = 'one' FOR NO KEY UPDATE SKIP LOCKED",
    database,
  );
  expect(free.rowCount).toBe(0);
  await unlock();
  await server.ask("result", "one");
  expect(await markOf(database, "one")).toMatchObject(first);
});

/** Cancel the run by the library's own statements, in the client's transaction. */
async function cancelIn(client: PoolClient, database: string) {
  const library = createSystemDatabase({
    systemDatabaseUrl: databaseUrl(database),
    logger: new GlobalLogger(undefined, { logLevel: "warn" }),
    serializer: DBOSJSON,
  });
  try {
    await library.cancelWorkflows(["one"], false, undefined, client);
  } finally {
    await library.destroy();
  }
}

const claimIn = (client: PoolClient) =>
  client.query("UPDATE dbos.workflow_status SET owner_xid = 'another' WHERE workflow_uuid = 'one'");

it.each([
  { what: "cancelled", change: cancelIn, ended: "Workflow one has been cancelled" },
  { what: "taken over", change: claimIn, ended: "Workflow one is no longer owned by this execution" },
])("a mark waits for a transaction in which its run is $what, and is then not made", async ({ change, ended }) => {
  const { database, server } = await marking();
  await hold(database, "one");
  await server.ask("start", "one", { input: "held" });
  await expect.poll(() => executed(database, "one"), patience).toEqual(["begun"]);
  const pool = openPool(databaseUrl(database));
  const other = await pool.connect();
  onTestFinished(async () => {
    other.release(true);
    await pool.end();
  });
  await other.query("BEGIN");
  await change(other, database);
  await release(database, "one");
  const isAnswered = async () => (await executed(database, "one")).length === 2;
  await expect.poll(async () => (await isWaiting(database)) || (await isAnswered()), patience).toBe(true);
  const wasAnswered = await isAnswered();
  await other.query("COMMIT");
  await expect.poll(isAnswered, patience).toBe(true);
  expect(await markOf(database, "one")).toBeUndefined();
  expect((await executed(database, "one"))[1]).toContain(ended);
  // Or the statement did not wait for the run's row.
  expect(wasAnswered).toBe(false);
});

const databaseClock = async (database: string) => {
  const { rows } = await asAdmin("SELECT extract(epoch FROM clock_timestamp())::float8 * 1000 AS now", database);
  return Math.floor((rows as { now: number }[])[0]?.now ?? NaN);
};

/** The type of the claim in the library's table of runs, and that of each column of its primary key. */
const runTable = async (database: string) => {
  const columns = `SELECT attname AS name, format_type(atttypid, atttypmod) AS type,
    attnum = ANY(SELECT unnest(conkey) FROM pg_constraint WHERE conrelid = attrelid AND contype = 'p') AS key
    FROM pg_attribute WHERE attrelid = 'dbos.workflow_status'::regclass AND attnum > 0 ORDER BY attname`;
  const rows = (await asAdmin(columns, database)).rows as { name: string; type: string; key: boolean }[];
  return rows.filter(({ name, key }) => key || name === "owner_xid");
};

it("a run marks itself on the table of runs that the library creates", async () => {
  const run = await marking();
  const { database } = run;
  expect(await runTable(database)).toEqual([
    { name: "owner_xid", type: "text", key: false },
    { name: "workflow_uuid", type: "text", key: true },
  ]);
  const before = await databaseClock(database);
  expect(await outcomeOf(run, "once")).toBe("true");
  const mark = await markOf(database, "once");
  expect(mark).toEqual({ ...first, detectedAt: expect.any(Number) as number });
  expect(mark?.detectedAt).toBeGreaterThanOrEqual(before);
  expect(mark?.detectedAt).toBeLessThanOrEqual(await databaseClock(database));
  expect(await outcomeOf(run, "longest")).toBe("true");
});

it("marking a run again, as after an answer that was lost, succeeds and keeps the first mark", async () => {
  const mark = { ...first, detectedAt: expect.any(Number) as number };
  const marked = (await outcomeOf(await marking(), "twice")) as Record<string, unknown>;
  expect(marked).toEqual({ retried: "false", mark, again: "false", after: mark });
  expect(marked.after).toEqual(marked.mark);
});

const aborted = "AbortError: This operation was aborted";
const misplaced = "RecordRefusal: record_invalid: not a call's place";
const outside = "OutsideRunError: Only the run itself can be marked as interrupted, between its steps";

it("a run that closes, is not shown to be its own or is marked from elsewhere has no mark", async () => {
  const run = await marking();
  const outcomes = {
    closing: aborted,
    closingUnowned: [
      { asked: ["mark"], ended: aborted },
      { asked: ["mark", "cancelled"], ended: aborted },
    ],
    // Between the two checks that precede another try of a statement whose answer was lost.
    closingRetried: { asked: ["mark", "cancelled"], ended: aborted },
    disowned: "Error: The run could not be marked as interrupted, though this execution owns it",
    // Without the code of the store's failure, which the run would end with.
    refused: "Error: The interruption of the run could not be saved",
    misplaced: [misplaced, misplaced],
    elsewhere: { inStep: outside, ofAnother: outside, outside },
  };
  for (const [input, outcome] of Object.entries(outcomes)) {
    expect(await outcomeOf(run, input)).toEqual(outcome);
    expect(await markOf(run.database, input)).toBeUndefined();
  }
});
