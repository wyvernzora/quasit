import { expect, test } from "vitest";

import * as api from "@quasit/api";

import { anyRun, listQuery, moreRows, rowCeiling } from "../../src/runs/query.js";
import { pathOf } from "../support/path-of.js";

const listPath = (...asked: Parameters<typeof listQuery>) =>
  pathOf(options => api.listRuns(listQuery(...asked), options));

test("a list asks for its newest rows narrowed by every filter, as many as it shows, with no cursor", async () => {
  expect(await listPath(anyRun)).toBe("/runs?limit=50");
  const filters = { workflow: "w1", task: "a/b", status: "failed", startedBy: "test" } as const;
  expect(await listPath(filters, 100)).toBe("/runs?task=a%2Fb&status=failed&workflow=w1&test=true&limit=100");
  expect(await listPath({ ...anyRun, startedBy: "notest" })).toBe("/runs?test=false&limit=50");
  expect(await listPath({ ...anyRun, startedBy: "hand" })).toBe("/runs?test=false&origin=request&limit=50");
});

test("each Load older shows 50 more rows, up to the 500 the server answers in one request", () => {
  expect(rowCeiling).toBe(500);
  expect(moreRows(50)).toBe(100);
  expect(moreRows(450)).toBe(500);
  expect(moreRows(480)).toBe(500);
  expect(moreRows(500)).toBe(500);
});
