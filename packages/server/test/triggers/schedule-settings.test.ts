import { expect, test } from "vitest";

import type { JsonObject } from "@quasit/core";

import { scheduleOf } from "../../src/triggers/schedule-settings.js";

const fail = (code: string, field: string, rule: string) => new Error(`${code} ${field} ${rule}`);
const read = (settings: JsonObject, every?: number) => scheduleOf(every, settings, fail);

const daily = "0 9 * * *";
const five = "/with/cron Expected five cron fields or a nickname";
const zone = "/with/timezone Expected a known time zone name";

test.each<[JsonObject, string]>([
  [{ cron: daily, zone: "UTC" }, "/with Unknown schedule setting"],
  [{}, "/with/cron Expected a cron expression as text"],
  [{ cron: 5 }, "/with/cron Expected a cron expression as text"],
  [{ cron: daily, timezone: "" }, zone],
  [{ cron: daily, timezone: 5 }, zone],
  [{ cron: daily, timezone: "Mars/Olympus" }, zone],
  [{ cron: "2030-01-01T00:00:00" }, five],
  [{ cron: "Tue Jan 01 2030 00:00:00" }, five],
  [{ cron: "0 12:30 * * *" }, five],
  [{ cron: "  " }, five],
  [{ cron: "* * * *" }, five],
  [{ cron: "0 * * * * *" }, five],
  [{ cron: "@reboot" }, five],
  [{ cron: "61 * * * *" }, "/with/cron The cron expression is not valid"],
  [{ cron: "0 0 31 2 *" }, "/with/cron The cron expression never matches"],
])("a schedule of %j is refused, quoting no value", (settings, rule) => {
  expect(() => read(settings)).toThrow(new Error("schedule_invalid " + rule));
});

test("a schedule takes no interval", () => {
  expect(() => read({ cron: daily }, 60)).toThrow(new Error("every_unexpected /every A schedule takes no every"));
});

test.each(["@yearly", " @HOURLY ", "0 0 L * *"])("a schedule of %j is taken", cron => {
  expect(read({ cron }).nextRun()).toBeInstanceOf(Date);
});

// America/New_York skips 02:00 to 03:00 on 2027-03-14 and repeats 01:00 to 02:00 on 2027-11-07. A time in the gap comes
// once at 03:00, a time in the repeated hour once at its first occurrence, and every other day is unchanged.
const newYork = "America/New_York";
test.each([
  [{ cron: daily }, "2027-01-01T12:00:00.000Z", ["2027-01-02T09:00:00.000Z"]],
  [{ cron: daily, timezone: "Asia/Tokyo" }, "2027-01-01T12:00:00.000Z", ["2027-01-02T00:00:00.000Z"]],
  [
    { cron: "30 2 * * *", timezone: newYork },
    "2027-03-13T12:00:00.000Z",
    ["2027-03-14T07:00:00.000Z", "2027-03-15T06:30:00.000Z"],
  ],
  // 02:00 does not exist and comes at 03:00, which the expression also names: one time that night, not two.
  [
    { cron: "0 2,3 * * *", timezone: newYork },
    "2027-03-14T06:00:00.000Z",
    ["2027-03-14T07:00:00.000Z", "2027-03-15T06:00:00.000Z", "2027-03-15T07:00:00.000Z"],
  ],
  [
    { cron: "30 1 * * *", timezone: newYork },
    "2027-11-06T12:00:00.000Z",
    ["2027-11-07T05:30:00.000Z", "2027-11-08T06:30:00.000Z"],
  ],
  // Hours that are listed come as one hour does, and not as those of a wildcard, which come twice.
  [
    { cron: "30 1,3 * * *", timezone: newYork },
    "2027-11-06T12:00:00.000Z",
    ["2027-11-07T05:30:00.000Z", "2027-11-07T08:30:00.000Z", "2027-11-08T06:30:00.000Z"],
  ],
])("the times of %j after %s", (settings, after, times) => {
  const named = read(settings).nextRuns(times.length, new Date(after));
  expect(named.map(time => time.toISOString())).toEqual(times);
});
