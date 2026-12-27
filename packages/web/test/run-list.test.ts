import { expect, test } from "vitest";

import type { RunSummary } from "../src/api.js";
import { cursor, listPath, matches, newer, noFilters, older } from "../src/run-list.js";

const run = (extra: Partial<RunSummary> = {}): RunSummary => ({
  runId: "r",
  task: "support/route-ticket",
  startedAt: 0,
  status: "failed",
  origin: "request",
  ...extra,
});

test("the list asks for a page, sending only the filters that narrow it", () => {
  expect(listPath(noFilters, undefined)).toBe("/runs?limit=50");
  const filters = { task: " support/route ticket ", status: "failed", test: "test", workflow: "" } as const;
  expect(listPath(filters, "c&1")).toBe(
    "/runs?limit=50&task=support%2Froute+ticket&status=failed&test=true&after=c%261",
  );
  expect(listPath({ ...noFilters, test: "other" }, undefined)).toBe("/runs?limit=50&test=false");
});

test("a run passes the filters by the task's exact name, its status and whether it is a test run", () => {
  expect(matches(noFilters, run())).toBe(true);
  expect(matches({ ...noFilters, task: "support/route-ticket" }, run())).toBe(true);
  expect(matches({ ...noFilters, task: "support/route" }, run())).toBe(false);
  expect(matches({ ...noFilters, status: "succeeded" }, run())).toBe(false);
  expect(matches({ ...noFilters, test: "test" }, run())).toBe(false);
  expect(matches({ ...noFilters, test: "test" }, run({ test: true }))).toBe(true);
  expect(matches({ ...noFilters, test: "other" }, run({ test: true }))).toBe(false);
});

test("the list asks for the runs of one workflow, and keeps only the runs it started", () => {
  const filters = { ...noFilters, workflow: "0d9c1f0e-6f0b" };
  expect(listPath(filters, undefined)).toBe("/runs?limit=50&workflow=0d9c1f0e-6f0b");
  expect(matches(filters, run({ workflow: { id: "0d9c1f0e-6f0b", name: "tickets" } }))).toBe(true);
  expect(matches(filters, run({ workflow: { id: "other", name: "tickets" } }))).toBe(false);
  expect(matches(filters, run())).toBe(false);
  expect(matches(noFilters, run({ workflow: { id: "other", name: "tickets" } }))).toBe(true);
});

test("paging back follows each answer's next, and an answer without one is the end", () => {
  const first = older([], "c1");
  expect([first, cursor(first)]).toEqual([["c1"], "c1"]);
  const second = older(first, "c2");
  expect(cursor(second)).toBe("c2");
  expect(older(second, undefined)).toBe(second);
  expect(newer(second)).toEqual(["c1"]);
  expect(cursor(newer(first))).toBeUndefined();
});
