import type { PoolClient } from "pg";
import { expect, it, vi } from "vitest";

import { reconcileCancellation } from "../../../dist/durable/cancellation/reconcile.js";
import { waitingQueue } from "../../../dist/durable/library.js";
import type { MovingHost } from "../../../dist/durable/waits/move.js";
import { type WakingCall, wakeRun } from "../../../dist/durable/waits/wake.js";
import { endRunOfWait, readWait, type WaitEnd, writeWait } from "../../../dist/store/waits/store.js";
import {
  ask,
  claim,
  decidingHost,
  facts,
  holdOne,
  inTurn,
  lockWaiters,
  unhurried,
  unlaunched,
} from "../../support/durable/cancelling.ts";
import { losingCommits } from "../../support/durable/commits.ts";
import { launchedLibrary } from "../../support/durable/library.ts";
import { storedRun } from "../../support/durable/recorded.ts";
import { durableTest } from "../../support/durable/test.ts";
import { asAdmin } from "../../support/store/admin.ts";

import { left, newWait, openWait, placeOf, startLeaving, waitingPlace } from "./leaving.ts";

const reached = { outcome: "reached", endedAt: 1_700_000_600_456 } as const;
const answeredWith = (answer: string): WaitEnd => ({
  outcome: "approved",
  endedAt: 1_700_000_000_456,
  answered: { actor: "ada", answer },
});
/** The row after this end. */
const endedBy = ({ outcome, endedAt, answered }: WaitEnd) => ({ ...openWait, outcome, endedAt, ...answered });

const wait = newWait("one");

/** A run that waits, on a database on which nothing is launched. */
async function atRest() {
  const world = await unlaunched();
  const { database, library, pool, begin } = world;
  await begin("one");
  await writeWait(pool, wait);
  await library.resumeWorkflows(["one"], waitingQueue);
  const wake = (endOf: WakingCall["endOf"], host: Partial<MovingHost> = {}) =>
    wakeRun({ sessions: pool, library, ...host }, { waitId: wait.id, endOf, signal: unhurried() });
  return {
    ...world,
    wake,
    row: () => readWait(pool, wait.id),
    place: () => placeOf(database, "one"),
  };
}

const onItsQueue = { ...waitingPlace, queue: "runs" };
const stillOpen = { ...wait, ...openWait };

durableTest("a run that is woken is taken up once, and goes on after the step that it did", async ({ durable }) => {
  const run = await startLeaving(durable);
  expect(await run.outcome).toEqual(left);
  const host = { sessions: run.pool, library: launchedLibrary() };
  const endOf = vi.fn(() => reached);
  const woken = await wakeRun(host, { waitId: run.wait.id, endOf, signal: unhurried() });
  const row = { ...run.wait, ...endedBy(reached) };
  expect(woken).toEqual({ state: "woken", wait: row });
  expect(endOf).toHaveBeenCalledExactlyOnceWith({ ...run.wait, ...openWait });
  expect(await durable.runs().result(run.id)).toBe("went on");
  expect(await storedRun(durable.database, run.id)).toMatchObject({ status: "SUCCESS", recovery_attempts: "1" });
  expect(run.first).toHaveBeenCalledOnce();
  expect(await run.row()).toEqual(row);
});

it("a run whose waking was stored without an answer is woken, once", async () => {
  const world = await atRest();
  const resume = vi.fn(world.library.resumeWorkflows.bind(world.library));
  let sealed = 0;
  const endOf = () => answeredWith(`sealed ${String((sealed += 1))}`);
  const host = { sessions: losingCommits(world.pool, ["unanswered"]), library: { resumeWorkflows: resume } };
  const row = { ...wait, ...endedBy(answeredWith("sealed 1")) };
  expect(await world.wake(endOf, host)).toEqual({ state: "woken", wait: row });
  expect(resume).toHaveBeenCalledOnce();
  expect(await world.row()).toEqual(row);
  expect(await world.place()).toEqual(onItsQueue);
});

it("a wake whose commit was lost does not take the same decision of another for its own", async () => {
  const { database, pool, wake } = await atRest();
  let other: ReturnType<typeof wake> | undefined;
  const lose = async () => {
    other = wake(() => answeredWith("of another"));
    await lockWaiters(database, 1);
    throw new Error("Connection terminated unexpectedly");
  };
  const own = await wake(() => answeredWith("own"), { sessions: losingCommits(pool, ["unsent"], lose) });
  const row = { ...wait, ...endedBy(answeredWith("of another")) };
  expect(own).toEqual({ state: "ended", wait: row });
  expect(await other).toEqual({ state: "woken", wait: row });
});

it("a wait that was ended but whose run the library did not move is open", async () => {
  const world = await atRest();
  let written: unknown;
  const resumeWorkflows = async (...given: unknown[]) => {
    written = (await readWait(given[4] as PoolClient, wait.id))?.outcome;
    throw new Error("sentinel");
  };
  await expect(world.wake(() => reached, { library: { resumeWorkflows } })).rejects.toThrow("Database request failed");
  expect(written).toBe("reached");
  expect(await world.row()).toEqual(stillOpen);
  expect(await world.place()).toEqual(waitingPlace);
});

type World = Awaited<ReturnType<typeof atRest>>;

it.each<{ what: string; before: (world: World) => Promise<unknown>; told: object }>([
  {
    what: "whose run has ended",
    before: ({ pool }) => endRunOfWait(pool, wait.id, "cancelled"),
    told: { state: "ended", wait: { ...stillOpen, runEnd: "cancelled" } },
  },
  {
    what: "whose run is asked to be cancelled",
    before: world => ask(world, "one"),
    told: { state: "requested", wait: stillOpen },
  },
  {
    what: "that is not there",
    before: ({ pool }) => pool.query("DELETE FROM quasit_run_wait"),
    told: { state: "absent" },
  },
])("a wait $what is not ended, and its run stays where it is", async ({ before, told }) => {
  const world = await atRest();
  await before(world);
  const row = await world.row();
  const endOf = vi.fn(() => reached);
  expect(await world.wake(endOf)).toEqual(told);
  expect(endOf).not.toHaveBeenCalled();
  expect(await world.row()).toEqual(row);
  expect(await world.place()).toEqual(waitingPlace);
});

it("a wait that does not end yet stays open", async () => {
  const world = await atRest();
  expect(await world.wake(() => undefined)).toEqual({ state: "undecided", wait: stillOpen });
  expect(await world.row()).toEqual(stillOpen);
  expect(await world.place()).toEqual(waitingPlace);
});

const cancelledPlace = { ...waitingPlace, status: "CANCELLED" };

it("a run that was cancelled as it waited is not brought back", async () => {
  const world = await atRest();
  await ask(world, "one");
  await reconcileCancellation(decidingHost(world), "one", unhurried());
  const told = await world.wake(() => reached);
  expect(await world.place()).toEqual(cancelledPlace);
  expect(told).toEqual({ state: "away", wait: stillOpen });
  expect(await world.row()).toEqual(stillOpen);
});

it("a wake does not move another run than the one that it holds", async () => {
  const { database, begin, wake } = await atRest();
  await begin("two");
  const unlock = await holdOne(database);
  const told = wake(() => reached).then(String, String);
  await lockWaiters(database, 1);
  await asAdmin("UPDATE quasit_run_wait SET run_id = 'two'", database);
  await unlock();
  expect(await told).toBe("Error: The wait was given to another run");
  expect(await placeOf(database, "two")).toEqual({ status: "PENDING", queue: "runs", claim });
});

it("of two wakes at once the first ends the wait, and the second is told of that end", async () => {
  const { database, wake, row, place } = await atRest();
  const second = vi.fn(() => answeredWith("second"));
  const told = await inTurn(
    database,
    () => wake(() => answeredWith("first")),
    () => wake(second),
  );
  const ended = { ...wait, ...endedBy(answeredWith("first")) };
  expect(told).toEqual([
    { state: "woken", wait: ended },
    { state: "ended", wait: ended },
  ]);
  expect(second).not.toHaveBeenCalled();
  expect(await row()).toEqual(ended);
  expect(await place()).toEqual(onItsQueue);
});

it("a wake that comes to the run after its cancellation changes nothing", async () => {
  const world = await atRest();
  await ask(world, "one");
  const cancel = () => reconcileCancellation(decidingHost(world), "one", unhurried());
  const [decided, told] = await inTurn(world.database, cancel, () => world.wake(() => reached));
  expect(decided).toMatchObject({ resolution: "confirmed" });
  expect(told).toEqual({ state: "away", wait: stillOpen });
  expect(await world.place()).toEqual(cancelledPlace);
  expect(await world.row()).toEqual(stillOpen);
});

it("a wake that comes to the run before a request to cancel it stays, and the request is kept", async () => {
  const world = await atRest();
  const [told] = await inTurn(
    world.database,
    () => world.wake(() => reached),
    () => ask(world, "one"),
  );
  expect(told).toMatchObject({ state: "woken" });
  expect(await world.place()).toEqual(onItsQueue);
  expect(await world.row()).toEqual({ ...wait, ...endedBy(reached) });
  expect(await facts(world.database, "one")).toMatchObject({ resolution: null });
});
