import { setTimeout as delay } from "node:timers/promises";

import { expect, it } from "vitest";

import { asAdmin, databaseUrl, openPool, randomName } from "../../support/store/database.js";
import { probationMs, probationWindowMs } from "../../../dist/durable/start-up/launches.js";
import { asking } from "../../support/durable/asking.ts";
import { facts } from "../../support/durable/cancelling.ts";
import { durableProcess } from "../../support/durable/child.ts";
import { fatal, hold, marks, release, storedRun } from "../../support/durable/recorded.ts";

const patience = { timeout: 10_000 };

const taken = (attempts: string) => ({ status: "PENDING", recovery_attempts: attempts });

/** Two launches that a run ended the process of, beside one that did nothing wrong and one that waited for a place. */
async function killTwice(database: string) {
  const first = durableProcess();
  await first.ask("open", database, { concurrency: 2 });
  await hold(database, "healthy");
  await first.ask("start", "healthy");
  await first.ask("start", "bad", { input: fatal });
  await first.ask("start", "waiting");
  const second = durableProcess();
  for (const [process, attempts] of [
    [first, "1"],
    [second, "2"],
  ] as const) {
    if (process === second) {
      await second.ask("reopen", database, { concurrency: 2 });
    }
    for (const id of ["healthy", "bad"]) {
      await expect.poll(() => storedRun(database, id), patience).toMatchObject(taken(attempts));
    }
    // It may end before it has answered.
    await process.ask("ready").catch(() => undefined);
    await process.ended;
  }
}

it("two launches that a run ends the process of make the next ones hold, which spends no attempt", async () => {
  const database = randomName("quasit_test");
  await killTwice(database);
  for (const end of ["kill", "close", "kill"]) {
    const held = durableProcess();
    await held.ask("reopen", database);
    expect(await held.ask("state")).toEqual({ status: "held", reason: "failed_launches", runs: ["healthy", "bad"] });
    await held.ask("ready");
    // Time for many polls of the queue, had the library been launched.
    await new Promise(resolve => setTimeout(resolve, 500));
    expect(await held.ask("begun")).toEqual([]);
    expect(await storedRun(database, "healthy")).toMatchObject(taken("2"));
    expect(await storedRun(database, "bad")).toMatchObject(taken("2"));
    await (end === "kill" ? held.kill() : held.ask("closeRuns", "0"));
  }
});

it("cancelling the bad run while held lets the next launch run the healthy one to its result", async () => {
  const database = randomName("quasit_test");
  await killTwice(database);
  const held = durableProcess();
  await held.ask("reopen", database);
  // Nothing was cancelled, so a launch would fail as before.
  expect(await held.ask("cancel", "unknown")).toBeUndefined();
  await held.ask("closeRuns", "0");
  const again = durableProcess();
  await again.ask("reopen", database);
  expect(await again.ask("state")).toMatchObject({ reason: "failed_launches" });
  expect(await again.ask("cancel", "bad")).toMatchObject({ id: "bad", status: "CANCELLED" });
  await again.kill();
  await release(database, "healthy");
  const next = durableProcess();
  await next.ask("reopen", database);
  expect(await next.ask("state")).toEqual({ status: "running" });
  await next.ask("ready");
  expect(await next.ask("result", "healthy")).toBe("healthy 1 2");
  expect(await next.ask("result", "waiting")).toBe("waiting 1 2");
  // The library calls the bodies of what it took at once in any order.
  expect(((await next.ask("begun")) as string[]).sort()).toEqual(["healthy", "waiting"]);
});

it("a request to cancel the bad run lets the next launch run the healthy one, one for a run that waited does not", async () => {
  const database = randomName("quasit_test");
  await killTwice(database);
  const { ask, resolution } = asking(database);
  for (const id of ["waiting", "bad"]) {
    const held = durableProcess();
    await held.ask("reopen", database);
    expect(await held.ask("state")).toMatchObject({ reason: "failed_launches", runs: ["healthy", "bad"] });
    await ask(id);
    await held.kill();
  }
  expect(await facts(database, "bad")).toMatchObject({ status: "PENDING", resolution: null });
  await release(database, "healthy");
  const next = durableProcess();
  await next.ask("reopen", database);
  expect(await next.ask("state")).toEqual({ status: "running" });
  // The body of these runs, unlike that of the server, does not look for the request itself.
  expect(await resolution("bad")).toBe("confirmed");
  await next.ask("ready");
  expect(await next.ask("result", "healthy")).toBe("healthy 1 2");
  expect(await next.ask("begun")).toEqual(["healthy"]);
  expect(await storedRun(database, "bad")).toMatchObject({ status: "CANCELLED" });
});

it("launches that fail after the request to cancel a run hold the runs again", async () => {
  const database = randomName("quasit_test");
  await killTwice(database);
  const { ask, pool } = asking(database);
  await ask("bad");
  await pool.query(`INSERT INTO quasit_durable_launches (began_at)
    SELECT requested_at + later FROM quasit_run_cancellation, generate_series(1, 2) AS later`);
  const held = durableProcess();
  await held.ask("reopen", database);
  expect(await held.ask("state")).toMatchObject({ reason: "failed_launches", runs: ["healthy", "bad"] });
});

type End = "killed" | "closed" | "healthy" | "nearly healthy";

const launch = (end: End) => (beginsAt: number) => ({ beginsAt, end });

const killed = launch("killed");
const closed = launch("closed");
const healthy = launch("healthy");
const nearlyHealthy = launch("nearly healthy");

/** Launch at each time, on a new process, and end it as said. Answers whether the launch after them and `change` holds. */
async function stateAfter(launches: readonly ReturnType<typeof killed>[], change?: string) {
  const database = randomName("quasit_test");
  let opened = false;
  for (const { beginsAt, end } of launches) {
    const server = durableProcess();
    await server.ask(opened ? "reopen" : "open", database, { beginsAt });
    opened = true;
    if (end === "closed") {
      await server.ask("closeRuns", "0");
    }
    if (end === "healthy") {
      await server.ask("advance", String(probationMs));
      await expect.poll(() => marks(database), patience).toBe(0);
    }
    if (end === "nearly healthy") {
      await server.ask("advance", String(probationMs - 1));
      // Time in which the mark would be gone.
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    await server.kill();
  }
  if (change) {
    await asAdmin(change, database);
  }
  const last = durableProcess();
  await last.ask("reopen", database, { beginsAt: 100 * probationWindowMs });
  return last.ask("state");
}

it.each([
  ["one killed launch", [killed(0)]],
  ["a close between two killed launches", [killed(0), closed(1), killed(2)]],
  ["a launch that outlived its probation between two that did not", [killed(0), healthy(1), killed(2)]],
  ["two killed launches further apart than the window", [killed(0), killed(probationWindowMs + 1)]],
])("the next launch runs after %s", async (_, launches) => {
  expect(await stateAfter(launches)).toEqual({ status: "running" });
});

it.each([
  ["two killed launches on the same Postgres, a window apart", [killed(0), killed(probationWindowMs)]],
  ["a killed launch and one killed just before it had outlived its probation", [killed(0), nearlyHealthy(1)]],
  ["a close and then two killed launches", [closed(0), killed(1), killed(2)]],
])("however late, the next launch holds after %s", async (_, launches) => {
  // Nothing ran, so no run is named.
  expect(await stateAfter(launches)).toEqual({ status: "held", reason: "failed_launches", runs: [] });
});

/** As if Postgres had been started again after the first launches, so many of them. */
const restartedAfter = (launches: number) =>
  `UPDATE quasit_durable_launches SET database_started_at = database_started_at - 1 WHERE launch <= ${String(launches)}`;

it.each([
  ["two killed launches, both on a Postgres of before", 2],
  ["a killed launch on a Postgres of before and one on that of now", 1],
])("the next launch runs after %s", async (_, before) => {
  expect(await stateAfter([killed(0), killed(1)], restartedAfter(before))).toEqual({ status: "running" });
});

it("a launch does not wait for who reads the table of the launches", async () => {
  const database = randomName("quasit_test");
  const first = durableProcess();
  await first.ask("open", database);
  await first.ask("closeRuns", "0");
  const pool = openPool(databaseUrl(database));
  const reader = await pool.connect();
  await reader.query("BEGIN");
  await reader.query("SELECT FROM quasit_durable_launches");
  const launch = durableProcess().ask("reopen", database);
  expect(await Promise.race([launch.then(() => "launched"), delay(20_000, "waited")])).toBe("launched");
  reader.release();
  await pool.end();
});

it("marks from before the start of Postgres was kept count, in a table that gets the column for it", async () => {
  const withoutColumn = "ALTER TABLE quasit_durable_launches DROP COLUMN database_started_at";
  const state = await stateAfter([killed(0), killed(1)], withoutColumn);
  expect(state).toEqual({ status: "held", reason: "failed_launches", runs: [] });
});
