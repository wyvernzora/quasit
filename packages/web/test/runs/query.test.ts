import { expect, test } from "vitest";

import * as api from "@quasit/api/internal";

import { anyRun, listQuery, type RunFilters } from "../../src/runs/query.js";
import { pathOf } from "../support/path-of.js";

const listPath = (filters: RunFilters) => pathOf(options => api.listSavedRuns(listQuery(filters), options));

test("a list is narrowed by every filter", async () => {
  expect(await listPath(anyRun)).toBe("/v2/runs");
  const filters = { automation: "w1", task: "t1", status: "failed", startedBy: "test" } as const;
  expect(await listPath(filters)).toBe("/v2/runs?taskId=t1&automation=w1&test=true&status=failed");
  expect(await listPath({ ...anyRun, startedBy: "notest" })).toBe("/v2/runs?test=false");
  expect(await listPath({ ...anyRun, startedBy: "hand" })).toBe("/v2/runs?test=false&origin=request");
});
