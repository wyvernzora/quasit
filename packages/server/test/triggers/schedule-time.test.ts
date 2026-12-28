import { expect, onTestFinished, test, vi } from "vitest";

import { clocks, scheduled, scheduleServer } from "../support/schedule-workspace.js";
import { triggerFiles } from "../support/trigger-workspace.js";

const hour = 3600000;

test("a yearly time fires neither early nor late", async () => {
  clocks("2027-01-02T00:00:00.000Z");
  const t = await scheduleServer(scheduled('{ cron: "0 0 1 1 *" }'));
  const wait = Date.parse("2028-01-01T00:00:00.000Z") - Date.now();
  // Waiting out a year in one-minute timers takes too long, so the wall clock skips most of it. The pending timer
  // stays as far from firing as it was.
  vi.setSystemTime(Date.now() + wait - 10 * 60000);
  await vi.advanceTimersByTimeAsync(10 * 60000 - 1);
  expect(t.fired).toEqual([]);
  expect(vi.getTimerCount()).toBeGreaterThan(0);
  await vi.advanceTimersByTimeAsync(1);
  await t.settle();
  expect(t.fired).toEqual([
    { workflow: "flow", at: "2028-01-01T00:00:00.000Z", scheduledAt: "2028-01-01T00:00:00.000Z" },
  ]);
});

test("a wall clock that moves on while timers do not, as across a suspend, still fires at the time", async () => {
  clocks("2027-01-01T10:00:00.000Z");
  const t = await scheduleServer(scheduled('{ cron: "0 9 * * *" }'));
  // Setting the clock leaves every pending timer as far from firing as it was.
  vi.setSystemTime(new Date("2027-01-02T08:00:00.000Z"));
  await vi.advanceTimersByTimeAsync(60000);
  expect(t.fired).toEqual([]);
  await vi.advanceTimersByTimeAsync(59 * 60000);
  await t.settle();
  expect(t.fired).toEqual([
    { workflow: "flow", at: "2027-01-02T09:00:00.000Z", scheduledAt: "2027-01-02T09:00:00.000Z" },
  ]);
});

test("a wall clock that moves past the time while timers do not fires within a minute, once", async () => {
  clocks("2027-01-01T10:00:00.000Z");
  const t = await scheduleServer(scheduled('{ cron: "0 9 * * *" }'));
  vi.setSystemTime(new Date("2027-01-02T10:00:00.000Z"));
  await vi.advanceTimersByTimeAsync(60000);
  await t.settle();
  expect(t.fired).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(23 * hour - 60000);
  await t.settle();
  expect(t.fired.map(({ scheduledAt }) => scheduledAt)).toEqual([
    "2027-01-02T09:00:00.000Z",
    "2027-01-03T09:00:00.000Z",
  ]);
  expect(t.fired[1]?.at).toBe("2027-01-03T09:00:00.000Z");
});

test("a schedule follows its time zone, and without one it is UTC whatever the process zone", async () => {
  const zone = process.env.TZ;
  process.env.TZ = "America/Los_Angeles";
  onTestFinished(() => {
    if (zone === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = zone;
    }
  });
  // The process zone took effect, so a schedule that used it would run at 17:00 UTC.
  expect(new Date("2027-01-01T12:00:00.000Z").getHours()).toBe(4);
  clocks("2027-01-01T12:00:00.000Z");
  const files = triggerFiles({
    flow: '[{ source: schedule, with: { cron: "0 9 * * *", timezone: Asia/Tokyo } }]',
    other: '[{ source: schedule, with: { cron: "0 9 * * *" } }]',
  });
  const t = await scheduleServer(files);
  await vi.advanceTimersByTimeAsync(24 * hour);
  await t.settle();
  expect(t.fired).toEqual([
    { workflow: "flow", at: "2027-01-02T00:00:00.000Z", scheduledAt: "2027-01-02T00:00:00.000Z" },
    { workflow: "other", at: "2027-01-02T09:00:00.000Z", scheduledAt: "2027-01-02T09:00:00.000Z" },
  ]);
});

// America/New_York skips 02:00 to 03:00 on 2027-03-14 and repeats 01:00 to 02:00 on 2027-11-07. A time in the gap runs
// once at 03:00, a time in the repeated hour runs once at its first occurrence, and every other day is unchanged.
test.each([
  ["30 2 * * *", "2027-03-13T12:00:00.000Z", ["2027-03-14T07:00:00.000Z", "2027-03-15T06:30:00.000Z"]],
  [
    "30 2,14 * * *",
    "2027-03-13T12:00:00.000Z",
    ["2027-03-13T19:30:00.000Z", "2027-03-14T07:00:00.000Z", "2027-03-14T18:30:00.000Z", "2027-03-15T06:30:00.000Z"],
  ],
  // 02:00 does not exist and runs at 03:00, which the expression also names: one run that night, not two.
  [
    "0 2,3 * * *",
    "2027-03-14T00:00:00.000Z",
    ["2027-03-14T07:00:00.000Z", "2027-03-15T06:00:00.000Z", "2027-03-15T07:00:00.000Z"],
  ],
  ["30 1 * * *", "2027-11-06T12:00:00.000Z", ["2027-11-07T05:30:00.000Z", "2027-11-08T06:30:00.000Z"]],
  [
    "30 1,13 * * *",
    "2027-11-06T12:00:00.000Z",
    ["2027-11-06T17:30:00.000Z", "2027-11-07T05:30:00.000Z", "2027-11-07T18:30:00.000Z", "2027-11-08T06:30:00.000Z"],
  ],
  ["30 2 * * *", "2027-11-06T12:00:00.000Z", ["2027-11-07T07:30:00.000Z", "2027-11-08T07:30:00.000Z"]],
  [
    "30 2,14 * * *",
    "2027-11-06T12:00:00.000Z",
    ["2027-11-06T18:30:00.000Z", "2027-11-07T07:30:00.000Z", "2027-11-07T19:30:00.000Z", "2027-11-08T07:30:00.000Z"],
  ],
])("in New York %s from %s runs at exactly these times", async (cron, start, expected) => {
  clocks(start);
  const t = await scheduleServer(scheduled(`{ cron: "${cron}", timezone: America/New_York }`));
  for (let step = 0; step < 48; step++) {
    await vi.advanceTimersByTimeAsync(hour);
    await t.settle();
  }
  expect(t.fired.map(run => run.at)).toEqual(expected);
  expect(t.times()).toEqual(expected);
});
