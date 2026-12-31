import { expect, it } from "vitest";

import { reconcileCancellation } from "../../../../dist/durable/cancellation/reconcile.js";
import { listClassifiedRuns } from "../../../../dist/durable/history/summary/list.js";
import { readClassifiedStats } from "../../../../dist/durable/history/summary/stats.js";
import { classifiedTally } from "../../../../dist/durable/history/summary/tally.js";
import { ask, decidingHost, unhurried } from "../../../support/durable/cancelling.ts";
import { classifiedWorld, recordedSources, withoutPayloads } from "../../../support/durable/classified.ts";

const day = 24 * 3_600_000;
const to = Date.parse("2026-12-27T09:00:00.000Z");
const from = to - 30 * day;
const asked = { window: "30d" } as const;
const iso = (time: number) => new Date(time).toISOString();

/** Runs in both windows, at each of their bounds and before them. */
async function months() {
  const world = await classifiedWorld();
  const flow = { workflowId: "w", workflowName: "W" };
  await world.storeAll({
    "at the end": { at: to, completedAt: to + 1 },
    "last of the window": { at: to - 1, completedAt: to + 9, attributes: flow },
    skipped: { at: to - day, completedAt: to },
    interrupted: { at: to - day, status: "ERROR", completedAt: to - day + 20 },
    endless: { at: to - day, status: "ERROR" },
    timed: { at: to - 2 * day, status: "CANCELLED", completedAt: to - 2 * day + 30 },
    cancelled: { at: to, status: "PENDING", attributes: flow },
    "first of the window": { at: from, status: "PENDING" },
    "last before": { at: from - 1 },
    "day 50": { at: to - 50 * day, completedAt: to },
    "first before": { at: from - 30 * day },
    "first before too": { at: from - 30 * day },
    "older than both": { at: from - 30 * day - 1 },
    "old failure": { at: from - 40 * day, status: "ERROR" },
    "old and queued": { at: from - 200 * day, status: "ENQUEUED", queue: "other", epoch: "past" },
    "old and delayed": { at: from - 300 * day, status: "DELAYED" },
    "old and running": { at: from - 400 * day, status: "PENDING", attributes: flow },
    "old and stopping": { at: from - 500 * day, status: "PENDING" },
    "old and parked": { at: from - 600 * day, status: "SUSPENDED" },
    "nobody's": { at: from, application: null },
    "nobody's old": { at: from - 700 * day, status: "PENDING", application: null },
  });
  await world.mark("interrupted");
  await world.mark("old and stopping");
  await ask(world, "cancelled");
  await reconcileCancellation(decidingHost(world), "cancelled", unhurried());
  await world.change("cancelled", `created_at = ${String(to - 3 * day)}, completed_at = ${String(to - 3 * day + 40)}`);
  await world.change("endless", `updated_at = ${String(to + 5_000)}`);
  return world;
}

const skips = { skipped: "still running" };

const none = { queued: 0, running: 0, stopping: 0, blocked: 0 };

it("counts each run of both windows and every unfinished one once, whatever the pages", async () => {
  const world = await months();
  await withoutPayloads(world);
  for (const pageSize of [1, 2, 3, 7, 1_000]) {
    const { sources, listings } = recordedSources(world, skips);
    const stats = await readClassifiedStats(sources, { asked, to }, { pageSize, maxPages: 30 });
    expect(stats, `pages of ${String(pageSize)}`).toMatchObject({
      from: iso(from),
      to: iso(to),
      runs: 7,
      previousRuns: 4,
      byStatus: { ...none, running: 1, succeeded: 1, skipped: 1, failed: 2, cancelled: 1, interrupted: 1 },
      // Of the runs that took 10, 20, 30 and 40 ms. The skipped one and the one without an end took no time.
      durationMs: { median: 20, p95: 40 },
      active: {
        queued: { count: 2, oldestCreatedAt: iso(from - 300 * day) },
        running: { count: 2, oldestCreatedAt: iso(from - 400 * day) },
        stopping: { count: 1, oldestCreatedAt: iso(from - 500 * day) },
        blocked: { count: 1, oldestCreatedAt: iso(from - 600 * day) },
      },
    });
    expect(stats.slices.reduce((sum, { runs }) => sum + runs, 0)).toBe(7);
    expect(stats.slices.reduce((sum, { failed }) => sum + failed, 0)).toBe(2);
    expect(listings.every(({ loadInput, loadOutput }) => loadInput === false && loadOutput === false)).toBe(true);
  }
});

it.each([{}, { workflow: "w" }, { test: "false" }] as const)("counts what a list of %j answers", async filter => {
  const world = await months();
  const { sources } = recordedSources(world, skips);
  const { runs, missing } = await listClassifiedRuns(sources, { limit: 100, asked: filter });
  expect({ missing, isEmpty: runs.length === 0 }).toEqual({ missing: 0, isEmpty: false });
  const tally = classifiedTally({ ...asked, ...filter }, to);
  for (const run of runs) {
    tally.add(run);
  }
  expect(await readClassifiedStats(sources, { asked: { ...asked, ...filter }, to })).toEqual(tally.answer());
});

it("reads none of the runs that ended before both windows once a page has ended among them", async () => {
  const world = await classifiedWorld();
  const ended = Array.from({ length: 20 }, (_, index) => [`ended ${String(index)}`, { at: from - 40 * day - index }]);
  await world.storeAll({ recent: { at: to - 1 }, old: { at: from - 90 * day, status: "ENQUEUED" } });
  await world.storeAll(Object.fromEntries(ended) as Record<string, { at: number }>);
  const { sources, listings, statements, skipsAsked } = recordedSources(world);
  const stats = await readClassifiedStats(sources, { asked, to }, { pageSize: 2, maxPages: 2 });
  expect(stats).toMatchObject({ runs: 1, active: { queued: { count: 1 } } });
  expect(skipsAsked).toEqual([["recent", "ended 0"], ["old"]]);
  expect({ listings: listings.length, statements: statements.length }).toEqual({ listings: 1 + 2, statements: 2 * 2 });
});

it("fails rather than answer a part when there is more than it may read", async () => {
  const world = await classifiedWorld();
  await world.storeAll({ a: { at: to - 1 }, b: { at: to - 2 }, c: { at: from - 90 * day, status: "ENQUEUED" } });
  const { sources, skipsAsked } = recordedSources(world);
  const read = (maxPages: number) => readClassifiedStats(sources, { asked, to }, { pageSize: 1, maxPages });
  await expect(read(2)).rejects.toMatchObject({ code: "limit" });
  expect(skipsAsked).toEqual([["a"], ["b"]]);
  expect(await read(3)).toMatchObject({ runs: 2, active: { queued: { count: 1 } } });
});
