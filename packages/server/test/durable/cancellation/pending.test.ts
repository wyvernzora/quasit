import { expect, it, onTestFinished, vi } from "vitest";

import { codes } from "@quasit/core";

import type { CloseGate } from "../../../dist/durable/cancellation/gate.js";
import { keepReconciling, type Passing } from "../../../dist/durable/cancellation/pending.js";
import { CancellationRequestedError, refuseRequested } from "../../../dist/durable/cancellation/requested.js";
import {
  ask,
  decidingHost,
  facts,
  lockWaiters,
  type Unlaunched,
  unlaunched,
} from "../../support/durable/cancelling.ts";
import { losingCommits } from "../../support/durable/commits.ts";
import { patience } from "../../support/durable/hosted.ts";
import { holdLock } from "../../support/durable/lock.ts";
import { openTransactions } from "../../support/durable/sessions.ts";
import { asAdmin } from "../../support/store/database.js";

const insert = "INSERT INTO quasit_run_cancellation (run_id, actor, requested_at) VALUES ($1, 'ada', $2)";

/** Runs under way, each asked to be cancelled a millisecond after the one before. */
async function pending(...ids: string[]) {
  const world = await unlaunched();
  for (const [at, id] of ids.entries()) {
    await world.begin(id);
    await asAdmin(insert, world.database, [id, at + 1]);
  }
  return world;
}

/** Passes that follow each other closely, and what they decided and logged. */
function passing(world: Unlaunched, given: Partial<Passing> = {}) {
  const decided: string[] = [];
  const log = vi.fn();
  const stop = keepReconciling({
    host: decidingHost(world),
    log,
    onDecided: ({ runId, resolution }) => decided.push(`${runId} ${String(resolution)}`),
    pauseMs: 20,
    ...given,
  });
  onTestFinished(stop);
  return { decided, log, stop };
}

const confirmed = (...ids: string[]) => ids.map(id => `${id} confirmed`);

const undecided = (runId: string) => ({
  level: "error",
  msg: "cancellation not decided",
  code: "cancellation_undecided",
  runId,
});

it("all pending requests are decided, oldest first, over as many pages as there are", async () => {
  const world = await pending("e", "d", "c", "b", "a");
  const { decided, log } = passing(world, { pageSize: 2 });
  await expect.poll(() => decided, patience).toEqual(confirmed("e", "d", "c", "b", "a"));
  await ask(world, "e");
  await world.begin("later");
  await ask(world, "later");
  await expect.poll(() => decided, patience).toEqual(confirmed("e", "d", "c", "b", "a", "later"));
  expect(log).not.toHaveBeenCalled();
});

it("a request that cannot be decided keeps none waiting, is told once and is decided once it can be", async () => {
  const world = await pending("bad", "good");
  let isBad = true;
  let tries = 0;
  const closeGate: CloseGate = async runId => {
    tries += runId === "bad" ? 1 : 0;
    if (isBad && runId === "bad") {
      return Promise.reject(new Error("a secret"));
    }
  };
  const { decided, log } = passing(world, { host: decidingHost(world, { closeGate }), pageSize: 1 });
  await expect.poll(() => tries, patience).toBeGreaterThan(2);
  expect(decided).toEqual(confirmed("good"));
  expect(await facts(world.database, "bad")).toMatchObject({ status: "PENDING", resolution: null });
  expect(log.mock.calls).toEqual([[undecided("bad")]]);
  isBad = false;
  await expect.poll(() => decided, patience).toEqual(confirmed("good", "bad"));
});

it("a gate that never answers and a run that is locked are given up in time, and tried after all others", async () => {
  const world = await pending("mute", "locked", "good");
  const { database, begin } = world;
  await begin("next");
  const unlock = await holdLock(
    database,
    "BEGIN; SELECT FROM dbos.workflow_status WHERE workflow_uuid = 'locked' FOR UPDATE",
  );
  const closed: string[] = [];
  const closeGate: CloseGate = async runId => {
    closed.push(runId);
    if (runId === "mute") {
      return new Promise(() => undefined);
    }
    if (runId === "good") {
      // The first pass has read its one page, so the second is the first to see it.
      await ask(world, "next");
    }
  };
  const { decided, log } = passing(world, { host: decidingHost(world, { closeGate }), limitMs: 1_000 });
  await expect.poll(() => closed.length, patience).toBeGreaterThanOrEqual(6);
  expect(closed.slice(0, 6)).toEqual(["mute", "locked", "good", "next", "mute", "locked"]);
  expect(decided).toEqual(confirmed("good", "next"));
  expect(log.mock.calls).toEqual([[undecided("mute")], [undecided("locked")]]);
  await unlock();
  await expect.poll(() => decided, patience).toEqual(confirmed("good", "next", "locked"));
});

it("a request that is committed behind the place of a pass is decided by a later one", async () => {
  const world = await pending("second", "third");
  const { database, pool, begin } = world;
  await begin("first");
  const late = await pool.connect();
  await late.query("BEGIN");
  await late.query(insert, ["first", 0]);
  const reached = Promise.withResolvers<undefined>();
  const committed = Promise.withResolvers<undefined>();
  const closeGate: CloseGate = async runId => {
    if (runId === "second") {
      reached.resolve(undefined);
      await committed.promise;
    }
  };
  const { decided } = passing(world, { host: decidingHost(world, { closeGate }), pageSize: 1 });
  await reached.promise;
  await late.query("COMMIT");
  late.release();
  committed.resolve(undefined);
  await expect.poll(() => decided, patience).toEqual(confirmed("second", "third", "first"));
  expect(await facts(database, "first")).toMatchObject({ status: "CANCELLED", resolution: "confirmed" });
});

it("a decision whose answer was lost for good is told by a later pass, though it is pending no more", async () => {
  const world = await pending("one");
  const { database, pool } = world;
  // The page and the request are read before the decision and its repetition.
  const sessions = losingCommits(pool, ["answered", "answered", "unanswered", "unanswered"]);
  const { decided, log } = passing(world, { host: decidingHost(world, { sessions }) });
  await expect.poll(() => log.mock.calls, patience).toEqual([[undecided("one")]]);
  expect(await facts(database, "one")).toMatchObject({ status: "CANCELLED", resolution: "confirmed" });
  await expect.poll(() => decided, patience).toEqual(confirmed("one"));
});

it("requests that cannot be read are told once, stay pending, and are decided once they can be", async () => {
  const world = await pending("one");
  const { database } = world;
  await asAdmin("ALTER TABLE quasit_run_cancellation RENAME TO away", database);
  await expect(refuseRequested(world.pool, "one")).rejects.toMatchObject({ cause: { code: codes.unavailable } });
  const { decided, log } = passing(world);
  await expect.poll(() => log.mock.calls.length, patience).toBe(1);
  await new Promise(resolve => setTimeout(resolve, 500));
  expect(log.mock.calls).toEqual([
    [{ level: "error", msg: "pending cancellations not read", code: "cancellations_unavailable" }],
  ]);
  await asAdmin("ALTER TABLE away RENAME TO quasit_run_cancellation", database);
  await expect.poll(() => decided, patience).toEqual(confirmed("one"));
});

it("a stop waits for nothing, leaves what was not decided pending and nothing under way", async () => {
  const world = await pending("one", "two");
  const { database } = world;
  const unlock = await holdLock(database, "BEGIN; SELECT FROM dbos.workflow_status FOR UPDATE");
  const waiting = passing(world);
  await lockWaiters(database, 1);
  await waiting.stop();
  const closeGate = vi.fn<CloseGate>(() => new Promise(() => undefined));
  const mute = passing(world, { host: decidingHost(world, { closeGate }) });
  await expect.poll(() => closeGate.mock.calls.length, patience).toBe(1);
  await mute.stop();
  await unlock();
  await expect.poll(() => openTransactions(database), patience).toBe(0);
  expect(closeGate).toHaveBeenCalledOnce();
  for (const id of ["one", "two"]) {
    expect(await facts(database, id)).toMatchObject({ status: "PENDING", resolution: null });
  }
  expect([...waiting.log.mock.calls, ...mute.log.mock.calls, ...waiting.decided, ...mute.decided]).toEqual([]);
});

it("a run is refused by any request for it, also one that no pass has come to", async () => {
  const world = await pending("asked", "confirmed", "lost");
  const { database, pool } = world;
  for (const id of ["confirmed", "lost"]) {
    await asAdmin("UPDATE quasit_run_cancellation SET resolution = $1 WHERE run_id = $1", database, [id]);
  }
  for (const id of ["asked", "confirmed", "lost"]) {
    await expect(refuseRequested(pool, id)).rejects.toThrow(CancellationRequestedError);
  }
  await expect(refuseRequested(pool, "healthy")).resolves.toBeUndefined();
});
