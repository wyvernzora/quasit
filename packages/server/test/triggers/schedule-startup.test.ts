import { expect, test, vi } from "vitest";

import { call } from "../support/api-workspace.js";
import { clocks, scheduled, scheduleServer } from "../support/schedule-workspace.js";
import { fakeTask, itemsOutput, triggerServer } from "../support/trigger-workspace.js";

/** A task named `schedule` that could serve as a polled source. */
const scheduleTask = {
  "tasks/schedule/task.yaml": fakeTask("schedule", { output: itemsOutput }),
  "tasks/schedule/task.md": "Claim.\n",
};

test.each([
  "@yearly",
  "@annually",
  "@monthly",
  "@weekly",
  "@daily",
  "@midnight",
  "@hourly",
  " @HOURLY ",
  "0 0 L * *",
  "0 0 15W * *",
  "0 0 LW * *",
  "0 0 * * 5#2",
  "0 0 * * FRI#L",
  "  0  0  *  *  *  ",
])("start-up runs a schedule of %j", async cron => {
  const t = await triggerServer(scheduled(`{ cron: "${cron}", timezone: Europe/Stockholm }`), { api: true });
  expect(t.server.workflows).toBe(1);
  expect(t.entries).toEqual([]);
  expect((await call(t.server.apiPort ?? 0, "GET", "/settings")).json).toMatchObject({ problems: [] });
});

test("the source schedule is the builtin one even when the workspace has a task of that name", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  const t = await scheduleServer({ ...scheduled('{ cron: "* * * * *" }'), ...scheduleTask });
  await vi.advanceTimersByTimeAsync(30000);
  await t.settle();
  expect(t.times()).toEqual(["2027-01-01T00:01:00.000Z"]);
  expect(t.calls("schedule")).toBe(0);
});
