import { expect, test } from "vitest";

import type { RunSummary } from "@quasit/api";
import * as api from "@quasit/api";

import { attentionLimit, failedRuns, seenTime, unseenRuns } from "../../src/notifications/attention.js";
import { pathOf } from "../support/path-of.js";

const midnight = new Date(2026, 11, 27).getTime();
const run = (startedAt: number, runId = String(startedAt)): RunSummary => ({
  runId,
  task: "helpdesk/triage",
  startedAt,
  status: "failed",
  origin: "trigger",
});

test("one read asks for the newest 100 failed runs that are not tests", async () => {
  expect(await pathOf(options => api.listRuns(failedRuns, options))).toBe("/runs?status=failed&test=false&limit=100");
  expect(attentionLimit).toBe(100);
});

test("a run that fails after the mark needs attention though it started before it", () => {
  const slow: RunSummary = { ...run(midnight + 10, "slow"), endedAt: midnight + 500 };
  const quick: RunSummary = { ...run(midnight + 20, "quick"), endedAt: midnight + 30 };
  expect(seenTime([quick])).toBe(midnight + 30);
  expect(seenTime([quick, slow])).toBe(midnight + 500);
  expect(unseenRuns([quick, slow], midnight, seenTime([quick]))).toEqual([slow]);
  expect(unseenRuns([quick, slow], midnight, midnight + 500)).toEqual([]);
});

test("a run counts for the day it failed, and the latest failure is listed first", () => {
  const overnight: RunSummary = { ...run(midnight - 600_000, "overnight"), endedAt: midnight + 900 };
  const yesterday: RunSummary = { ...run(midnight - 500_000, "yesterday"), endedAt: midnight - 1 };
  const morning: RunSummary = { ...run(midnight + 100, "morning"), endedAt: midnight + 200 };
  expect(unseenRuns([morning, yesterday, overnight], midnight, undefined)).toEqual([overnight, morning]);
});
