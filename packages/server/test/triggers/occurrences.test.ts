import { expect, test } from "vitest";

import { dueOccurrence, isCurrentTimer, isTimely, type OccurrenceBounds } from "../../src/triggers/occurrences.js";
import { scheduleOf } from "../../src/triggers/schedule-settings.js";

const second = 1000;
const minute = 60 * second;
const noon = Date.parse("2027-01-01T12:00:00.000Z");
const longAgo = Date.parse("2026-01-01T00:00:00.000Z");

const scheduleIn = (timezone: string, cron: string) =>
  scheduleOf(undefined, { cron, timezone }, (code, field, rule) => new Error(`${code} ${field}: ${rule}`));

const daily = scheduleIn("UTC", "0 12 * * *");

const dueAtNoon = (bounds: Partial<OccurrenceBounds>) =>
  dueOccurrence(daily, { now: noon, effectiveAt: longAgo, ...bounds });

const iso = (instant: number | undefined) => instant && new Date(instant).toISOString();

test("a time decided before the clock went back is not due again for a timer enabled anew", () => {
  const reenabled = { effectiveAt: noon - 5 * second, now: noon + second };
  // Without the decision the new timer would fire for noon, so only the decision can hold it back.
  expect(dueAtNoon(reenabled)).toBe(noon);
  expect(dueAtNoon({ ...reenabled, lastDecidedAt: noon })).toBeUndefined();
  expect(dueAtNoon({ ...reenabled, lastDecidedAt: noon - 1 })).toBe(noon);
});

test("a time up to the discarded instant is not due, whichever of it and the last decision is later", () => {
  expect(dueAtNoon({ discardedThrough: noon })).toBeUndefined();
  expect(dueAtNoon({ discardedThrough: noon - 1 })).toBe(noon);
  expect(dueAtNoon({ discardedThrough: noon, lastDecidedAt: noon - minute })).toBeUndefined();
  expect(dueAtNoon({ discardedThrough: noon - minute, lastDecidedAt: noon })).toBeUndefined();
});

test("a restart fires for a time 30 seconds ago and for none a millisecond older", () => {
  expect(dueAtNoon({ now: noon + 30 * second })).toBe(noon);
  expect(dueAtNoon({ now: noon + 30 * second + 1 })).toBeUndefined();
  // A database clock can report fractions of a millisecond.
  expect(dueAtNoon({ now: noon + 30 * second + 0.5 })).toBeUndefined();
});

test("a time is due from its very millisecond, not before", () => {
  expect(dueAtNoon({ now: noon - 1 })).toBeUndefined();
  expect(dueAtNoon({ now: noon })).toBe(noon);
});

test("a time before the timer took effect is not due", () => {
  expect(dueAtNoon({ now: noon + 2, effectiveAt: noon + 1 })).toBeUndefined();
  expect(dueAtNoon({ now: noon + 2, effectiveAt: noon })).toBe(noon);
});

test("a due time is timely until 30 seconds after it, from less than 30 seconds before it", () => {
  expect(isTimely(noon, noon + 30 * second)).toBe(true);
  expect(isTimely(noon, noon + 30 * second + 1)).toBe(false);
  expect(isTimely(noon, noon - 30 * second + 1)).toBe(true);
  expect(isTimely(noon, noon - 30 * second)).toBe(false);
});

// America/New_York repeats 01:00 to 02:00 on 2027-11-07: first from 05:00 UTC, then from 06:00 UTC.
test("a wake after a stall in a repeated hour finds the one time an uninterrupted timer would", () => {
  const schedule = scheduleIn("America/New_York", "*/20 * * * *");
  const uninterrupted = schedule.nextRuns(9, new Date("2027-11-07T04:50:00.000Z")).map(time => time.getTime());
  const wokenAfter = (ms: number) =>
    uninterrupted.map(time => dueOccurrence(schedule, { now: time + ms, effectiveAt: longAgo }));
  expect(wokenAfter(20 * second).map(iso)).toEqual([
    "2027-11-07T05:00:00.000Z",
    "2027-11-07T05:20:00.000Z",
    "2027-11-07T05:40:00.000Z",
    "2027-11-07T06:00:00.000Z",
    "2027-11-07T06:20:00.000Z",
    "2027-11-07T06:40:00.000Z",
    "2027-11-07T07:00:00.000Z",
    "2027-11-07T07:20:00.000Z",
    "2027-11-07T07:40:00.000Z",
  ]);
  expect(wokenAfter(20 * second)).toEqual(uninterrupted);
  expect(wokenAfter(10 * minute)).toEqual(uninterrupted.map(() => undefined));
});

test("a fixed time in a repeated hour is due at its first occurrence only", () => {
  const schedule = scheduleIn("America/New_York", "30 1 * * *");
  const dueAt = (now: string) => iso(dueOccurrence(schedule, { now: Date.parse(now), effectiveAt: longAgo }));
  expect(dueAt("2027-11-07T05:30:10.000Z")).toBe("2027-11-07T05:30:00.000Z");
  expect(dueAt("2027-11-07T06:30:10.000Z")).toBeUndefined();
});

test("a timer stays current through a rename, and not once it is replaced or disabled", () => {
  const fired = { workflowId: "flow", generation: 3, name: "Before" };
  const renamed = { ...fired, name: "After" };
  expect(isCurrentTimer(fired, renamed)).toBe(true);
  expect(isCurrentTimer(fired, { ...fired, generation: 4 })).toBe(false);
  expect(isCurrentTimer(fired, { ...fired, workflowId: "other" })).toBe(false);
  expect(isCurrentTimer(fired, undefined)).toBe(false);
});
