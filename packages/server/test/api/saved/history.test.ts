import { setTimeout } from "node:timers/promises";

import { expect, it, onTestFinished, vi } from "vitest";

import { listSavedRuns, type ListSavedRunsParams, readSavedRunStats, readSpentTokens } from "@quasit/api/internal";

import type { ReadBounds } from "../../../dist/durable/history/summary/bounds.js";
import { listClassifiedRuns } from "../../../dist/durable/history/summary/list.js";
import { readClassifiedStats } from "../../../dist/durable/history/summary/stats.js";
import type { SavedServices } from "../../../src/api/saved/services.js";
import { classifiedWorld, type ClassifiedWorld, recordedSources } from "../../support/durable/classified.js";
import { decisions } from "../../support/durable/decisions.js";
import { answered, apiWorkspace, noRuns, refusalOf, there } from "../../support/saved/api.js";
import { withPostgres } from "../../support/store/database.js";

/** What reads the runs of this world, and each time that it asked the library for some. */
function readersOf(world: ClassifiedWorld, bounds?: ReadBounds) {
  const { sources, listings } = recordedSources(world);
  const runs: SavedServices["runs"] = {
    ...noRuns,
    list: query => listClassifiedRuns(sources, query, bounds),
    stats: query => readClassifiedStats(sources, query, bounds),
  };
  return { runs, listings };
}

const cursorOf = (place: unknown) => Buffer.from(JSON.stringify(place)).toString("base64url");

const plain = { task: "greet", taskId: "t1", origin: "request" };
const flow = { task: "greet", taskId: "t1", workflowId: "w1", workflowName: "Mornings", origin: "trigger" };

withPostgres("the runs of saved tasks", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("lists them in pages, each filter telling its own apart", async () => {
    const world = await classifiedWorld();
    const at = Date.now() - 1_000;
    await world.storeAll({
      plain: { at, attributes: plain, completedAt: at + 5 },
      other: { at: at + 1, attributes: { ...plain, task: "count", taskId: "t2" }, status: "ERROR" },
      flowing: { at: at + 2, attributes: flow, status: "PENDING" },
      tested: { at: at + 3, attributes: { ...plain, test: true }, status: "ENQUEUED" },
    });
    const { viaOf } = await apiWorkspace(url(), opening);
    const via = await viaOf({ runs: readersOf(world).runs });
    const first = await listSavedRuns({ limit: 3 }, { via });
    const after = there(first.next);
    const automation = { id: "w1", name: "Mornings" };
    expect(first.runs).toEqual([
      { ...plain, test: true, runId: "tested", status: "queued", rawStatus: "ENQUEUED", createdAt: at + 3 },
      {
        ...{ task: "greet", taskId: "t1", automation, origin: "trigger" },
        ...{ runId: "flowing", status: "running", rawStatus: "PENDING", createdAt: at + 2 },
      },
      {
        ...{ ...plain, task: "count", taskId: "t2" },
        ...{ runId: "other", status: "failed", rawStatus: "ERROR", createdAt: at + 1 },
      },
    ]);
    expect(await listSavedRuns({ limit: 3, after }, { via })).toEqual({
      runs: [
        { ...plain, runId: "plain", status: "succeeded", rawStatus: "SUCCESS", createdAt: at, completedAt: at + 5 },
      ],
    });
    const kept: readonly [ListSavedRunsParams, string][] = [
      [{ task: "count" }, "other"],
      [{ taskId: "t2" }, "other"],
      [{ automation: "w1" }, "flowing"],
      [{ origin: "trigger" }, "flowing"],
      [{ test: "true" }, "tested"],
      [{ status: "failed" }, "other"],
    ];
    for (const [asked, runId] of kept) {
      expect([asked, (await listSavedRuns(asked, { via })).runs]).toMatchObject([asked, [{ runId }]]);
    }
    const altered = [after.slice(1), ...[[at], [-1, "a"], [0.5, "a"], [9e15, "a"], ["0", "a"]].map(cursorOf)];
    for (const wrong of altered) {
      expect([wrong, await refusalOf(listSavedRuns({ after: wrong }, { via }))]).toEqual([
        wrong,
        { status: 400, code: "invalid", reason: "malformed" },
      ]);
    }
  });

  it("tells the figures of a window, and none of more runs than are counted at once", async () => {
    const world = await classifiedWorld();
    const at = Date.now() - 60_000;
    await world.storeAll({
      ended: { at, attributes: plain, completedAt: at + 5 },
      failed: { at: at + 1, attributes: plain, status: "ERROR" },
      old: { at: at - 100 * 86_400_000, attributes: plain, status: "ENQUEUED" },
      other: { at: at + 2, attributes: flow },
    });
    const { viaOf } = await apiWorkspace(url(), opening);
    const asked = { window: "1h", origin: "request" } as const;
    const figures = await readSavedRunStats(asked, { via: await viaOf({ runs: readersOf(world).runs }) });
    expect(Date.parse(figures.to) - Date.parse(figures.from)).toBe(3_600_000);
    expect(figures.slices).toHaveLength(12);
    expect(figures).toMatchObject({
      ...{ runs: 2, previousRuns: 0, durationMs: { median: 5, p95: 5 } },
      byStatus: { succeeded: 1, failed: 1, queued: 0 },
      active: { queued: { count: 1, oldestCreatedAt: new Date(at - 100 * 86_400_000).toISOString() } },
    });
    const via = await viaOf({ runs: readersOf(world, { pageSize: 1, maxPages: 2 }).runs });
    expect(await refusalOf(readSavedRunStats(asked, { via }))).toEqual({
      ...{ status: 422, code: "rejected", reason: "too_many_runs" },
    });
  });

  it("tells the tokens of the last eight days as their reader has them, the hour that goes on included", async () => {
    const { viaOf } = await apiWorkspace(url(), opening);
    const hours = [{ from: "2026-12-27T08:00:00.000Z", tokens: { count: 0, greet: 7 }, unknown: { greet: 1 } }];
    const asked: number[][] = [];
    const tokens = (...range: number[]) => Promise.resolve((asked.push(range), hours));
    const via = await viaOf({ runs: { ...noRuns, tokens } });
    const before = Date.now();
    const told = await readSpentTokens({ via });
    const to = Date.parse(told.to);
    const from = to - 192 * 3_600_000;
    expect(to % 3_600_000).toBe(0);
    expect(to).toBeGreaterThan(before);
    expect(to - Date.now()).toBeLessThanOrEqual(3_600_000);
    expect(asked).toEqual([[from, to]]);
    expect(told).toEqual({ from: new Date(from).toISOString(), to: told.to, hours });
  });

  it("waits no longer than its time for a library that repeats its reads without end", async () => {
    const { viaOf } = await apiWorkspace(url(), opening);
    const never = () => new Promise<never>(() => undefined);
    const via = await viaOf({ runs: { ...noRuns, list: never, stats: never, tokens: never } });
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
    onTestFinished(() => {
      timeout.mockRestore();
    });
    for (const read of [
      () => listSavedRuns({}, { via }),
      () => readSavedRunStats({}, { via }),
      () => readSpentTokens({ via }),
    ]) {
      const waiting = setTimeout(1_000, "it still waits", { ref: false });
      expect(await Promise.race([refusalOf(read()), waiting])).toEqual({ status: 504, code: "timeout" });
    }
  });

  it.each(["/v2/runs?status=skipped", "/v2/runs/stats"])("reads no further for who left: %s", async path => {
    const world = await classifiedWorld();
    const at = Date.now() - 1_000;
    await world.storeAll({ a: { at }, b: { at: at + 1 }, c: { at: at + 2 } });
    const { appWith } = await apiWorkspace(url(), opening);
    const { runs, listings } = readersOf(world, { pageSize: 1, maxPages: 10 });
    await answered(appWith({ runs }), path);
    expect(listings.length).toBeGreaterThan(1);
    listings.length = 0;
    const leaving = new AbortController();
    const readings: Promise<unknown>[] = [];
    const leftAtOnce =
      <Query, Answer>(read: (query: Query) => Promise<Answer>) =>
      (query: Query) => {
        const reading = read(query);
        readings.push(reading);
        leaving.abort();
        return reading;
      };
    const app = appWith({ runs: { ...runs, list: leftAtOnce(runs.list), stats: leftAtOnce(runs.stats) } });
    await answered(app, path, { signal: leaving.signal });
    // The answer does not wait for the reader.
    await Promise.allSettled(readings);
    expect(listings).toHaveLength(1);
    const left = await answered(appWith({ runs }), path, { signal: AbortSignal.abort() });
    expect(await left.json()).toEqual({ code: "invalid", reason: "aborted" });
  });
});
