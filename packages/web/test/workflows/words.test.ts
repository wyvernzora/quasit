import { expect, test } from "vitest";

import { daySum, everyText, interval, lastRunText, triggerWords, wordsText } from "../../src/workflows/words.js";

test("an interval is written in the largest unit that divides it at least twice", () => {
  expect(everyText(60)).toBe("60 s");
  expect(everyText(45)).toBe("45 s");
  expect(everyText(90)).toBe("90 s");
  expect(everyText(120)).toBe("2 min");
  expect(everyText(3600)).toBe("60 min");
  expect(everyText(7200)).toBe("2 h");
  expect(everyText(21_600)).toBe("6 h");
  expect(everyText(5400)).toBe("90 min");
  expect(interval(86_400)).toEqual({ every: 24, unit: "h" });
  expect(interval(7)).toEqual({ every: 7, unit: "s" });
});

test("a newest run of today is its time alone, an older one keeps its day", () => {
  const now = new Date(2026, 11, 27, 12, 0, 0).getTime();
  expect(lastRunText(new Date(2026, 11, 27, 4, 36, 13).getTime(), now)).toBe("04:36:13");
  expect(lastRunText(new Date(2026, 11, 26, 17, 40, 2).getTime(), now)).toBe("Yesterday 17:40:02");
  expect(lastRunText(new Date(2026, 11, 24, 7, 0, 0).getTime(), now)).toBe("24 Dec 07:00:00");
});

test("a poll reads as the short name of its source and how often", () => {
  expect(triggerWords({ source: "helpdesk/claim-tickets", every: 30, with: { leaseSeconds: 600 } })).toEqual({
    text: "polls claim-tickets every 30 s",
  });
  expect(triggerWords({ source: "claim", every: 600 })).toEqual({ text: "polls claim every 10 min" });
  // A disabled workflow is checked for its shape only, so its trigger can lack the interval.
  expect(triggerWords({ source: "support/claim" })).toEqual({ text: "polls claim" });
});

test("a schedule reads as its expression and its zone, UTC when it names none", () => {
  expect(triggerWords({ source: "schedule", with: { cron: "0 7 * * *", timezone: "Europe/Stockholm" } })).toEqual({
    cron: "0 7 * * *",
    zone: "Europe/Stockholm",
  });
  expect(triggerWords({ source: "schedule", with: { cron: "@daily" } })).toEqual({ cron: "@daily", zone: "UTC" });
  expect(triggerWords({ source: "schedule", with: { cron: "@daily", timezone: "" } })).toEqual({
    cron: "@daily",
    zone: "UTC",
  });
  expect(triggerWords({ source: "schedule" })).toEqual({ cron: "", zone: "UTC" });
});

test("the words as one line put the zone after the expression", () => {
  expect(wordsText({ cron: "0 9 * * MON", zone: "UTC" })).toBe("0 9 * * MON, UTC");
  expect(wordsText({ text: "polls claim every 60 s" })).toBe("polls claim every 60 s");
});

test("the chart's line counts the day's runs and failures, timing a lone failure", () => {
  const at = new Date(2026, 11, 27, 3, 12, 40).getTime();
  expect(daySum(0, 0)).toBe("0 runs in the last 24 hours.");
  expect(daySum(1, 0)).toBe("1 run in the last 24 hours, 0 failed.");
  expect(daySum(1912, 2, at)).toBe("1,912 runs in the last 24 hours, 2 failed.");
  expect(daySum(912, 1, at)).toBe("912 runs in the last 24 hours, 1 failed at 03:12.");
  expect(daySum(912, 1)).toBe("912 runs in the last 24 hours, 1 failed.");
});
