import { expect, it } from "vitest";

import { ask, facts, storedIntent } from "../../support/durable/cancelling.ts";
import { durableProcess } from "../../support/durable/child.ts";
import { stopped } from "../../support/durable/deciding.ts";
import { patience } from "../../support/durable/hosted.ts";
import { executed, hold, release, storedRun } from "../../support/durable/recorded.ts";
import { databaseUrl, openPool, randomName } from "../../support/store/database.js";

/** A process whose one place is taken by a run that is in its second step. */
async function busy() {
  const database = randomName("quasit_test");
  const host = durableProcess();
  await host.ask("open", database, { concurrency: 1 });
  await host.ask("ready");
  await hold(database, "busy");
  await host.ask("start", "busy");
  await expect.poll(() => executed(database, "busy"), patience).toEqual(["first", "second"]);
  return { database, host };
}

const confirmed = { status: "CANCELLED", owner: null, resolution: "confirmed", actor: "ada" };

/**
 * Take the runs up again twice. Each time the request is decided before any run begins, and is then as the first of the
 * two left it. A run that is started after that shows that the queue has been worked off.
 */
async function restartedTwice(database: string, id: string) {
  const ends: unknown[] = [];
  for (const time of ["once", "twice"]) {
    const host = durableProcess();
    await host.ask("reopen", database);
    expect(await host.ask("state")).toEqual({ status: "running" });
    expect(await host.ask("decideCancellation", id)).toMatchObject({ runId: id, resolution: "confirmed" });
    expect(await facts(database, id)).toEqual(confirmed);
    ends.push({ run: await storedRun(database, id), intent: await storedIntent(database, id) });
    await host.ask("ready");
    await host.ask("start", time);
    await host.ask("result", time);
    expect(await host.ask("begun")).not.toContain(id);
    await host.ask("closeRuns", "10000");
    await host.kill();
  }
  expect(ends[1]).toEqual(ends[0]);
  return ends[0] as { run: Record<string, unknown>; intent: object };
}

it("a request outlives a kill before its run was taken off the queue, and the run never begins", async () => {
  const { database, host } = await busy();
  await host.ask("start", "queued");
  expect(await host.ask("askToCancel", "queued", ["unanswered"])).toBe(stopped);
  await host.kill();
  expect(await facts(database, "queued")).toMatchObject({ status: "ENQUEUED", resolution: null });
  const requested = await storedIntent(database, "queued");
  await release(database, "busy");
  const { intent } = await restartedTwice(database, "queued");
  expect(intent).toEqual({ ...requested, resolution: "confirmed" });
  expect(await executed(database, "queued")).toEqual([]);
  expect(await storedRun(database, "busy")).toMatchObject({ status: "SUCCESS" });
});

/** The run that is under way, which another process than its host asks to be cancelled. */
async function askedElsewhere() {
  const world = await busy();
  const pool = openPool(databaseUrl(world.database));
  await ask({ pool }, "busy");
  await pool.end();
  return world;
}

it("a decision that was committed before a kill is found by the next hosts, and nothing is stamped again", async () => {
  const { database, host } = await askedElsewhere();
  expect(await host.ask("decideCancellation", "busy", ["answered", "unanswered"])).toBe(stopped);
  await host.kill();
  const ended = await storedRun(database, "busy");
  expect(await facts(database, "busy")).toEqual(confirmed);
  await release(database, "busy");
  const { run } = await restartedTwice(database, "busy");
  expect(run).toEqual(ended);
  expect(await executed(database, "busy")).toEqual(["first", "second"]);
});

it("a decision that a kill kept from its commit leaves the run as it was, and the next host makes it", async () => {
  const { database, host } = await askedElsewhere();
  const before = await storedRun(database, "busy");
  expect(await host.ask("decideCancellation", "busy", ["answered", "unsent"])).toBe(stopped);
  await host.kill();
  await expect.poll(() => facts(database, "busy"), patience).toMatchObject({ status: "PENDING", resolution: null });
  expect(await storedRun(database, "busy")).toEqual(before);
  await release(database, "busy");
  await restartedTwice(database, "busy");
  expect(await executed(database, "busy")).toEqual(["first", "second"]);
});

it("who waits for the result of a run under way hears of its cancellation, and the run saves no more steps", async () => {
  const { database, host } = await askedElsewhere();
  const result = host.ask("result", "busy").then(String, String);
  expect(await host.ask("decideCancellation", "busy")).toMatchObject({ resolution: "confirmed" });
  expect(await result).toContain("cancelled");
  await release(database, "busy");
  // The place that the run held is free again.
  await host.ask("start", "next");
  await host.ask("result", "next");
  expect(await executed(database, "busy")).toEqual(["first", "second"]);
  expect(await facts(database, "busy")).toEqual(confirmed);
});
