import { expect, it } from "vitest";

import type { RunPosition } from "../../../../dist/durable/history/metadata.js";
import { classifiedPage, type ClassifiedPageQuery } from "../../../../dist/durable/history/summary/page.js";
import { classifiedTally } from "../../../../dist/durable/history/summary/tally.js";

import { mark, metadata, noFacts, pageOf } from "./runs.js";

const idsOf = (page: ReturnType<typeof classifiedPage>) => page.runs.map(({ id }) => id);

it("leaves a skipped run out of the successes and says from where to fill the page", () => {
  const runs = [
    metadata("skip", { createdAt: 20, completedAt: 21 }),
    metadata("real", { createdAt: 10, completedAt: 15 }),
  ];
  const facts = { ...noFacts, skips: new Map([["skip", "running"]]) };
  const query = { limit: 1, status: "succeeded" } as const;

  const first = classifiedPage(pageOf(runs, 1), facts, query);
  expect(first).toEqual({ runs: [], next: { createdAt: 20, id: "skip" }, missing: 1 });
  const second = classifiedPage(pageOf(runs, 1, first.next), facts, query);
  expect(idsOf(second)).toEqual(["real"]);
  expect(second.missing).toBe(0);
  expect(second).not.toHaveProperty("next");

  const tally = classifiedTally({ window: "1h" }, 30);
  for (const run of classifiedPage(pageOf(runs, 2), facts, { limit: 2 }).runs) {
    tally.add(run);
  }
  const { byStatus, durationMs } = tally.answer();
  expect(byStatus).toMatchObject({ succeeded: 1, skipped: 1 });
  expect(durationMs).toEqual({ median: 5, p95: 5 });
});

it("answers each match once in the order of the runs, cutting within a millisecond", () => {
  const failed = { status: "ERROR" };
  const runs = [
    metadata("e", { ...failed, createdAt: 11 }),
    metadata("d", failed),
    metadata("c", { ...failed, interruption: mark }),
    metadata("b", failed),
    metadata("a", failed),
  ];
  const query: ClassifiedPageQuery = { limit: 2, status: "failed" };
  const first = classifiedPage(pageOf(runs, 4), noFacts, query);
  // Cut at its limit, so it ends at its own last run and not where the runs that were read end.
  expect(first).toMatchObject({ next: { createdAt: 10, id: "d" }, missing: 0 });
  const second = classifiedPage(pageOf(runs, 4, first.next), noFacts, query);
  expect([idsOf(first), idsOf(second)]).toEqual([
    ["e", "d"],
    ["b", "a"],
  ]);
  expect(second).not.toHaveProperty("next");
});

it("says how many are missing only while there are runs to read", () => {
  const next: RunPosition = { createdAt: 10, id: "a" };
  const query = { limit: 3 };
  expect(classifiedPage({ runs: [metadata("a")], next }, noFacts, query)).toMatchObject({ next, missing: 2 });
  expect(classifiedPage({ runs: [metadata("a")] }, noFacts, query).missing).toBe(0);
});

it("filters by what the run was admitted as", () => {
  const test = metadata("test", { attributes: { task: "a", test: true, origin: "request" } });
  const attributes = { task: "b", test: false, origin: "trigger", workflowId: "w", workflowName: "W" };
  const runs = [test, metadata("flow", { attributes })];
  const kept = (asked: ClassifiedPageQuery["asked"]) =>
    idsOf(classifiedPage({ runs }, noFacts, { limit: 5, ...(asked && { asked }) }));
  expect(kept({})).toEqual(["test", "flow"]);
  expect(kept({ task: "a" })).toEqual(["test"]);
  expect(kept({ test: "false" })).toEqual(["flow"]);
  expect(kept({ automation: "w", origin: "trigger" })).toEqual(["flow"]);
  expect(kept({ automation: "w", origin: "request" })).toEqual([]);
});
