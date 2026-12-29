import { expect, test } from "vitest";

import * as api from "@quasit/api";

import type { RunSummary } from "../../src/api/client.js";
import {
  attentionLimit,
  badgeText,
  capped,
  cappedWords,
  dayStart,
  failedRuns,
  seenTime,
  seenToast,
  unseenRuns,
} from "../../src/notifications/attention.js";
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

test("the day starts at the browser's local midnight", () => {
  expect(dayStart(midnight + 9 * 3_600_000)).toBe(midnight);
  expect(dayStart(midnight)).toBe(midnight);
  expect(dayStart(midnight - 1)).toBe(new Date(2026, 11, 26).getTime());
});

test("a failed run counts from midnight exactly, and not a millisecond before", () => {
  const runs = [run(midnight + 5), run(midnight), run(midnight - 1)];
  expect(unseenRuns(runs, midnight, undefined)).toEqual([run(midnight + 5), run(midnight)]);
});

test("a failed run that started at or before the seen time does not count, one after it does", () => {
  const runs = [run(midnight + 3000), run(midnight + 2000), run(midnight + 1000)];
  expect(unseenRuns(runs, midnight, midnight + 2000)).toEqual([run(midnight + 3000)]);
  expect(unseenRuns(runs, midnight, midnight + 1999)).toEqual([run(midnight + 3000), run(midnight + 2000)]);
});

test("the read is capped only when all 100 runs it answered need attention", () => {
  const full = Array.from({ length: 100 }, (_, index) => run(midnight + 100 - index));
  expect(capped(full, unseenRuns(full, midnight, undefined))).toBe(true);
  const older = [...full.slice(0, 99), run(midnight - 1)];
  expect(capped(older, unseenRuns(older, midnight, undefined))).toBe(false);
  expect(capped(full, unseenRuns(full, midnight, midnight + 1))).toBe(false);
  expect(capped(full.slice(1), unseenRuns(full.slice(1), midnight, undefined))).toBe(false);
  expect(cappedWords.before + cappedWords.link + cappedWords.after).toBe(
    "Showing the newest 100 failed runs of today.",
  );
  expect(cappedWords.link).toBe("failed runs");
});

test("the badge shows the count, and nothing at zero", () => {
  expect(badgeText(0)).toBeUndefined();
  expect(badgeText(1)).toBe("1");
  expect(badgeText(12)).toBe("12");
});

test("marking as seen keeps the newest start and says how many, one or many", () => {
  expect(seenTime([run(midnight + 3000), run(midnight + 9000), run(midnight + 1000)])).toBe(midnight + 9000);
  expect(seenToast(1)).toBe("Marked 1 failed run as seen. They stay on the Runs page.");
  expect(seenToast(3)).toBe("Marked 3 failed runs as seen. They stay on the Runs page.");
});
