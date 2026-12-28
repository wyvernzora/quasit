import { expect, test } from "vitest";

import type { RunSummary } from "../../src/api/client.js";
import {
  shortCommit,
  shortRun,
  startedBy,
  startedByLine,
  startedText,
  tookText,
  versionOf,
} from "../../src/runs/words.js";

const id = "0f3a9c21-7b44-4d2e-9a10-5e8c7d6b4a32";
const run = (extra: Partial<RunSummary> = {}): RunSummary => ({
  runId: id,
  task: "helpdesk/triage/triage-ticket",
  startedAt: 1000,
  status: "succeeded",
  origin: "request",
  ...extra,
});
const workflow = { id: "w1", name: "triage-new-tickets" };

test("a run ID shows its first eight characters and a commit its first seven", () => {
  expect(shortRun(id)).toBe("0f3a9c21");
  expect(shortCommit("4be2c91d0aa7f3e")).toBe("4be2c91");
});

test("the run table says who started a run for every origin", () => {
  expect(startedBy(run({ origin: "trigger", workflow }))).toEqual({ text: "triage-new-tickets", href: "#workflows" });
  expect(startedBy(run({ test: true }))).toEqual({ text: "Test" });
  expect(startedBy(run())).toEqual({ text: "By hand" });
  expect(startedBy(run({ workflow }))).toEqual({ text: "By hand, triage-new-tickets" });
  expect(startedBy(run({ origin: "failure", failedRun: id }))).toEqual({
    text: "Failure of 0f3a9c21",
    href: "#runs/" + id,
  });
  expect(startedBy(run({ origin: "failure" }))).toEqual({ text: "Told about a failure" });
});

test("the run page's sub-line says who started a run for every origin", () => {
  expect(startedByLine(run({ origin: "trigger", workflow }))).toEqual({ text: "started by triage-new-tickets" });
  expect(startedByLine(run({ test: true }))).toEqual({ text: "a test" });
  expect(startedByLine(run())).toEqual({ text: "started by hand" });
  expect(startedByLine(run({ workflow }))).toEqual({ text: "started by hand, triage-new-tickets" });
  expect(startedByLine(run({ origin: "failure", failedRun: id }))).toEqual({
    text: "told about the failure of ",
    run: id,
  });
  expect(startedByLine(run({ origin: "failure" }))).toEqual({ text: "told about a failure" });
});

test("a run took its recorded time, so far while it runs, and a dash when it stopped without an end", () => {
  expect(tookText(run({ endedAt: 8300 }), 99_000)).toBe("7.3 s");
  expect(tookText(run({ status: "running" }), 3500)).toBe("2.5 s so far");
  expect(tookText(run({ status: "interrupted" }), 99_000)).toBe("—");
});

test("a start reads as today, yesterday or a date, with the time of day", () => {
  const now = new Date(2026, 11, 27, 12, 0, 0).getTime();
  expect(startedText(new Date(2026, 11, 27, 9, 13, 58).getTime(), now)).toBe("Today 09:13:58");
  expect(startedText(new Date(2026, 11, 26, 17, 40, 2).getTime(), now)).toBe("Yesterday 17:40:02");
  expect(startedText(new Date(2026, 11, 24, 7, 0, 0).getTime(), now)).toBe("24 Dec 07:00:00");
});

test("a run's version is a draft under an overlay, its short commit, or nothing", () => {
  expect(versionOf(run({ overlayDigest: "d", commit: "4be2c91d0aa7" }))).toEqual({ draft: true });
  expect(versionOf(run({ commit: "4be2c91d0aa7" }))).toEqual({ commit: "4be2c91" });
  expect(versionOf(run())).toBeUndefined();
});
