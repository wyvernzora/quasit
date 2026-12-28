import { expect, test } from "vitest";

import { anyRun, listPath, moreRows, rowCeiling, statsPath } from "../../src/runs/query.js";

test("a list asks for its newest rows narrowed by every filter, as many as it shows, with no cursor", () => {
  expect(listPath(anyRun)).toBe("/runs?limit=50");
  const filters = { workflow: "w1", task: "a/b", status: "failed", startedBy: "test" } as const;
  expect(listPath(filters, 100)).toBe("/runs?task=a%2Fb&status=failed&workflow=w1&test=true&limit=100");
  expect(listPath({ ...anyRun, startedBy: "notest" })).toBe("/runs?test=false&limit=50");
  expect(listPath({ ...anyRun, startedBy: "hand" })).toBe("/runs?test=false&origin=request&limit=50");
});

test("each Load older shows 50 more rows, up to the 500 the server answers in one request", () => {
  expect(rowCeiling).toBe(500);
  expect(moreRows(50)).toBe(100);
  expect(moreRows(450)).toBe(500);
  expect(moreRows(480)).toBe(500);
  expect(moreRows(500)).toBe(500);
});

test("the figures are narrowed as the list is, except by status", () => {
  const filters = { workflow: "w1", task: "a/b", status: "failed", startedBy: "hand" } as const;
  expect(statsPath(filters, "7d")).toBe("/runs/stats?task=a%2Fb&workflow=w1&test=false&origin=request&window=7d");
  expect(statsPath(anyRun, "24h")).toBe("/runs/stats?window=24h");
});
