import { expect, test } from "vitest";

import { anyRun, listPath, statsPath } from "../src/run-query.js";

test("a list asks for one page narrowed by every filter, after a cursor when it has one", () => {
  expect(listPath(anyRun)).toBe("/runs?limit=50");
  const filters = { workflow: "w1", task: "a/b", status: "failed", startedBy: "test" } as const;
  expect(listPath(filters, "c9")).toBe("/runs?task=a%2Fb&status=failed&workflow=w1&test=true&limit=50&after=c9");
  expect(listPath({ ...anyRun, startedBy: "notest" })).toBe("/runs?test=false&limit=50");
  expect(listPath({ ...anyRun, startedBy: "hand" })).toBe("/runs?test=false&origin=request&limit=50");
});

test("the figures are narrowed as the list is, except by status", () => {
  const filters = { workflow: "w1", task: "a/b", status: "failed", startedBy: "hand" } as const;
  expect(statsPath(filters, "7d")).toBe("/runs/stats?task=a%2Fb&workflow=w1&test=false&origin=request&window=7d");
  expect(statsPath(anyRun, "24h")).toBe("/runs/stats?window=24h");
});
