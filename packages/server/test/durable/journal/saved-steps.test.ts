import { expect, it } from "vitest";

import { decodedOperation } from "../../../dist/durable/journal/saved-steps.js";
import { readSchedule } from "../../../dist/durable/patient-read.js";
import { asAdmin, randomName } from "../../support/store/database.js";
import { durableProcess } from "../../support/durable/child.ts";
import { longGraceMs, promptly } from "../../support/durable/closing.ts";
import { envelopeOf, outputOf } from "../../support/durable/evaluated.ts";
import { holdLock } from "../../support/durable/lock.ts";
import { executed, storedRun } from "../../support/durable/recorded.ts";

const patience = { timeout: 15_000, interval: 20 };
const waiting = { level: "warn", msg: "run waiting for its saved steps", code: "saved_steps_timeout", runId: "one" };
const waitingLine = JSON.stringify(waiting) + "\n";
const never = 600_000;

const lockSteps = (database: string) => holdLock(database, "BEGIN; LOCK TABLE dbos.operation_outputs");

type Server = ReturnType<typeof durableProcess>;

/** A process on a new database, whose reads of saved steps are tried again by the schedule. */
async function serverWith(database: string, schedule: object, options: object = {}) {
  const server = durableProcess();
  await server.ask("open", database, { queryTimeoutMs: 1_000, schedule, ...options });
  await server.ask("ready");
  return server;
}

const start = async (server: Server, id: string) =>
  server.ask("start", id, { input: await envelopeOf(id, "nested", { text: "a" }) });

async function output(server: Server, database: string, id: string) {
  await expect.poll(() => storedRun(database, id), patience).toMatchObject({ status: "SUCCESS" });
  return outputOf(id, await server.ask("result", id));
}

it("a server tries the read again after 1, 2 and 4 seconds, then about a minute apart", () => {
  expect(readSchedule).toEqual({ soonMs: [1_000, 2_000, 4_000], slowMs: 60_000 });
});

const stored = {
  ...{ workflow_uuid: "one", function_id: 2, function_name: "name", error: null, child_workflow_id: null },
  ...{ output: '{"json":"sealed","__dbos_serializer":"superjson"}', serialization: "js_superjson" },
  application_name: "quasit",
};

it.each([
  ["both answered and failed", { error: stored.output }],
  ["answered no text", { output: '{"json":7,"__dbos_serializer":"superjson"}' }],
  ["is in no known format", { serialization: "another" }],
  ["is of another application", { application_name: "another" }],
  ["is a child run", { child_workflow_id: "another" }],
])("a saved step that %s is unreadable", async (_, changed) => {
  expect(await decodedOperation("one", stored)).toEqual({ position: 2, name: "name", sealed: "sealed" });
  await expect(decodedOperation("one", { ...stored, ...changed })).rejects.toThrow(/^record_unreadable$/);
});

/** Wait until this many reads of the saved steps, one after another, have waited for the lock. */
async function readsBegun(database: string, count: number) {
  const blocked = `SELECT query_start::text AS began FROM pg_stat_activity WHERE datname = current_database()
    AND wait_event_type = 'Lock' AND query LIKE '%operation_outputs%'`;
  const seen = new Set<string>();
  const look = async () => {
    const { rows } = await asAdmin(blocked, database);
    for (const { began } of rows as { began: string }[]) {
      seen.add(began);
    }
    return seen.size;
  };
  await expect.poll(look, patience).toBeGreaterThanOrEqual(count);
}

/** When the first step of the run began. */
async function firstStepAt(database: string, id: string) {
  const query = "SELECT min(started_at_epoch_ms)::float8 AS at FROM dbos.operation_outputs WHERE workflow_uuid = $1";
  return ((await asAdmin(query, database, [id])).rows[0] as { at: number }).at;
}

it("a run whose saved steps time out once completes as one that found them at once", async () => {
  const database = randomName("quasit_test");
  const server = await serverWith(database, { soonMs: [50, 50, 50, 50], slowMs: never });
  const unlock = await lockSteps(database);
  await start(server, "one");
  await readsBegun(database, 2);
  await unlock();
  const answer = await output(server, database, "one");
  await start(server, "two");
  expect(await output(server, database, "two")).toEqual(answer);
  expect(await executed(database, "one")).toEqual(["inner"]);
  expect(server.output()).toBe("");
});

it("a run that waits for its saved steps says so once, and then it and the run behind it complete", async () => {
  const database = randomName("quasit_test");
  const server = await serverWith(database, { soonMs: [50], slowMs: 200 }, { concurrency: 1 });
  const unlock = await lockSteps(database);
  await start(server, "one");
  await expect.poll(() => storedRun(database, "one"), patience).toMatchObject({ status: "PENDING" });
  await start(server, "two");
  await expect.poll(() => server.output(), patience).toContain(waitingLine);
  await readsBegun(database, 3);
  expect(await executed(database, "one")).toEqual([]);
  expect(await storedRun(database, "two")).toMatchObject({ status: "ENQUEUED" });
  const unlockedAt = Date.now();
  await unlock();
  await output(server, database, "one");
  await output(server, database, "two");
  expect(await firstStepAt(database, "one")).toBeGreaterThanOrEqual(unlockedAt);
  // Nothing else is written, so nothing of the database is.
  expect(server.output()).toBe(waitingLine);
});

it("a close ends the wait for the saved steps at once, and the next launch completes the run", async () => {
  const database = randomName("quasit_test");
  const server = await serverWith(database, { soonMs: [], slowMs: never });
  const unlock = await lockSteps(database);
  await start(server, "one");
  await expect.poll(() => server.output(), patience).toContain(waitingLine);
  expect(await server.ask("isTiming")).toBe(true);
  await promptly(server.ask("closeRuns", String(longGraceMs)));
  // The rest of the grace is not waited for either.
  await expect.poll(() => server.ask("isTiming"), patience).toBe(false);
  expect(await server.ask("events")).toEqual([]);
  expect(await storedRun(database, "one")).toMatchObject({ status: "PENDING", completed_at: null });
  await server.kill();
  await unlock();
  const next = durableProcess();
  await next.ask("reopen", database);
  await next.ask("ready");
  expect(await output(next, database, "one")).toEqual({ from: "inner", input: { text: "a" } });
});

it("a run cancelled while it waits for its saved steps ends as cancelled, before they can be read", async () => {
  const database = randomName("quasit_test");
  const server = await serverWith(database, { soonMs: [], slowMs: 1_000 });
  const unlock = await lockSteps(database);
  await start(server, "one");
  await expect.poll(() => server.output(), patience).toContain(waitingLine);
  await server.ask("cancel", "one");
  await expect.poll(() => server.ask("events"), patience).toEqual(["threw Error: Workflow one has been cancelled"]);
  await unlock();
  expect(await storedRun(database, "one")).toMatchObject({ status: "CANCELLED" });
  expect(server.output()).not.toContain("run not evaluated");
});

it("another failure of the read of the saved steps ends the run at once", async () => {
  const database = randomName("quasit_test");
  const server = await serverWith(database, { soonMs: [50], slowMs: 200 });
  await asAdmin("ALTER TABLE dbos.operation_outputs RENAME TO elsewhere", database);
  await start(server, "one");
  await expect.poll(() => storedRun(database, "one"), patience).toMatchObject({ status: "ERROR" });
  await expect(server.ask("result", "one")).rejects.toThrow("internal");
  const cause = { code: "evaluation_failed", reason: "an unexpected error, such as one of the database" };
  const line = JSON.stringify({ level: "error", msg: "run not evaluated", runId: "one", ...cause });
  // The library then writes the failure that it stored.
  expect(server.output()).toMatch(new RegExp(`^${line}\\s+internal\\s+SafeFailure: internal\\s*$`));
});
