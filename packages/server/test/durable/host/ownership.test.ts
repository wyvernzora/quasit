import { expect, it } from "vitest";

import { asAdmin } from "../../support/store/admin.ts";
import {
  admitted,
  calls,
  type Desk,
  deskOf,
  hostedDatabase,
  hostedOutput,
  hostedProcess,
  type HostedProcess,
  outline,
  patience,
  scriptOf,
  startRun,
} from "../../support/durable/hosted.ts";
import type { HostedOptions } from "../../support/durable/hosting.ts";
import { holdLock } from "../../support/durable/lock.ts";
import { storedRun } from "../../support/durable/recorded.ts";
import { repository } from "../../support/ref-workspace.js";

/** Goes on to its second call whatever its first ends with. */
const files = scriptOf(
  "jobs/root",
  `const end = (call: Promise<unknown>) => call.then(() => "answered", () => "refused");
  return { first: await end(tools.first({})), second: await end(tools.second({})) };`,
  { first: "desk/first", second: "desk/second" },
);

/** Looks for work seldom, so that it is in no transaction when it is paused. */
const seldom = { pollingIntervalMs: 1_000 };

const lockSteps = (database: string) => holdLock(database, "BEGIN; LOCK TABLE dbos.operation_outputs");

/** A run on a process of its own, begun while something keeps it, and the desk that its tools are of. */
async function begun(options: HostedOptions, keep: (database: string, desk: Desk) => Promise<void>) {
  const stored = await hostedDatabase();
  const { database } = stored;
  const desk = await deskOf({ first: "1", second: "2" });
  const { connections } = desk;
  const run = await admitted(stored, await repository(files), { connections });
  const old = await hostedProcess(database, { connections, ...seldom, ...options });
  await keep(database, desk);
  await startRun(old, run);
  return { database, desk, id: run.id, old };
}

type Begun = Awaited<ReturnType<typeof begun>>;

const claimOf = async ({ database, id }: Begun) => {
  const { owner_xid: claim, executor_id: executor } = (await storedRun(database, id)) ?? {};
  return { claim, executor };
};

/**
 * Pause the process of the run and let another take the run over, up to its first tool, which is held. Then do what the
 * paused one waited for and let it go on.
 */
async function takeOver(taken: Begun, meanwhile: () => Promise<void>, afterwards: () => void = () => undefined) {
  const { database, desk, old } = taken;
  const before = await claimOf(taken);
  old.pause();
  await meanwhile();
  desk.hold("first");
  const { connections } = desk;
  const next = await hostedProcess(database, { connections });
  await expect.poll(() => calls(desk), patience).toEqual(["first"]);
  const after = await claimOf(taken);
  expect(after.executor).toBe(before.executor);
  expect([before.claim, after.claim]).toEqual([expect.any(String), expect.any(String)]);
  expect(after.claim).not.toBe(before.claim);
  afterwards();
  old.resume();
  return next;
}

/** The old attempt ends by the library's error alone, and the new one is the only that calls anything. */
async function endsWithNext(taken: Begun, next: HostedProcess, leases: number) {
  const { database, desk, id, old } = taken;
  const lost = `threw Error: Workflow ${id} is no longer owned by this execution`;
  const ends = async () => [...calls(desk).slice(1), ...((await old.ask("events")) as string[])];
  await expect.poll(ends, patience).not.toEqual([]);
  expect(calls(desk)).toEqual(["first"]);
  expect(await old.ask("events")).toEqual([lost]);
  expect(await old.ask("leases")).toEqual({ acquired: leases, released: leases });
  expect(await storedRun(database, id)).toMatchObject({ status: "PENDING" });
  desk.release("first");
  await expect(hostedOutput(next, id)).resolves.toEqual({ first: "answered", second: "answered" });
  expect(calls(desk)).toEqual(["first", "second"]);
  expect(await outline(database, id)).toEqual([
    ...["0 2", "1 2:3:0:open", "2 2:3:0/0:call", "3 2:3:0/0:result", "4 2:3:0/1:call", "5 2:3:0/1:result"],
    "6 2:3:0:close",
  ]);
  expect(await old.ask("events")).toEqual([lost]);
  expect(old.output() + next.output()).not.toContain('"level":"error"');
}

const lockTasks = (database: string) => holdLock(database, "BEGIN; LOCK TABLE quasit_task_revisions");

it.each([
  { what: "stored tasks", lock: lockTasks, code: "stored_tasks_unavailable", asked: { tasks: 1, saved: 1 } },
  { what: "saved steps", lock: lockSteps, code: "saved_steps_timeout", asked: { tasks: 0, saved: 1 } },
])("an attempt whose run is taken over while it pauses reads its $what no more", async ({ lock, code, asked }) => {
  let unlock: () => Promise<void> = () => Promise.resolve();
  const options = { queryTimeoutMs: 1_000, schedule: { soonMs: [], slowMs: 4_000 } };
  const taken = await begun(options, async database => {
    unlock = await lock(database);
  });
  await expect.poll(() => taken.old.output(), patience).toContain(`"code":"${code}"`);
  const next = await takeOver(taken, unlock);
  await endsWithNext(taken, next, 0);
  expect(await taken.old.ask("asked")).toEqual({ ...asked, begun: 0 });
});

/** Wait until the run's attempt waits for the lock with its read of the saved steps. */
const isReading = async (database: string) => {
  const blocked = `SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'
    AND query LIKE '%operation_outputs%'`;
  await expect.poll(async () => (await asAdmin(blocked, database)).rowCount, patience).toBe(1);
};

it("a run taken over while an attempt reads the saved steps is left to the other", async () => {
  let unlock: () => Promise<void> = () => Promise.resolve();
  const taken = await begun({}, async database => {
    unlock = await lockSteps(database);
  });
  await isReading(taken.database);
  const next = await takeOver(taken, unlock);
  await endsWithNext(taken, next, 0);
  // Neither its stored tasks nor its first step, in which it would ask its sources.
  expect(await taken.old.ask("asked")).toEqual({ tasks: 0, saved: 1, begun: 0 });
});

it("a run taken over while an attempt lists a connection for a call is left to the other", async () => {
  const taken = await begun({}, (_, desk) => {
    // The first is that of the discovery.
    desk.hold("list", 2);
    return Promise.resolve();
  });
  const { desk } = taken;
  await expect.poll(() => desk.entries, patience).toEqual(["list", "list"]);
  const answerOld = () => {
    desk.release("list", 2);
  };
  const next = await takeOver(taken, () => Promise.resolve(), answerOld);
  // One for the discovery and one for the call.
  await endsWithNext(taken, next, 2);
});
