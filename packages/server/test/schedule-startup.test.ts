import { expect, test, vi } from "vitest";

import { codes, QuasitError } from "@quasit/core";
import { openServer } from "@quasit/server";

import { clocks, scheduled, scheduleServer } from "./schedule-workspace.js";
import { fakeInference, serverWorkspace } from "./server-workspace.js";
import { fakeTask, itemsOutput, triggerFiles } from "./trigger-workspace.js";

async function open(files: Record<string, string>) {
  const workspace = await serverWorkspace(files);
  const inference = vi.fn(() => Promise.resolve(fakeInference().driver));
  return { opened: openServer({ workspace, memory: true, env: {}, inference }), inference };
}

/** A workspace whose workflow `flow` has a valid trigger first and a schedule trigger with this `with` second. */
const second = (settings: string, extra = "") =>
  triggerFiles({ flow: `[{ source: claim, every: 60 }, { source: schedule, with: ${settings}${extra} }]` });

/** A task named `schedule` that could serve as a polled source. */
const scheduleTask = {
  "tasks/schedule/task.yaml": fakeTask("schedule", { output: itemsOutput }),
  "tasks/schedule/task.md": "Claim.\n",
};

test.each([
  ["an interval", second('{ cron: "* * * * *" }', ", every: 60"), "A schedule trigger takes no every"],
  [
    "an interval, also beside a task named schedule",
    { ...second('{ cron: "* * * * *" }', ", every: 60"), ...scheduleTask },
    "A schedule trigger takes no every",
  ],
  ["an unknown setting", second('{ cron: "* * * * *", zone: UTC }'), "Unknown schedule setting zone"],
  ["no cron", second("{}"), "Expected a cron expression as text"],
  ["a numeric cron", second("{ cron: 5 }"), "Expected a cron expression as text"],
  ["an empty time zone", second('{ cron: "* * * * *", timezone: "" }'), "Expected a known time zone name"],
  ["a numeric time zone", second('{ cron: "* * * * *", timezone: 5 }'), "Expected a known time zone name"],
  ["an unknown time zone", second('{ cron: "* * * * *", timezone: Mars/Olympus }'), "Expected a known time zone name"],
  ["an ISO date", second('{ cron: "2030-01-01T00:00:00" }'), "Expected five cron fields or a nickname"],
  ["a date in five words", second('{ cron: "Tue Jan 01 2030 00:00:00" }'), "Expected five cron fields or a nickname"],
  ["a colon in a field", second('{ cron: "0 12:30 * * *" }'), "Expected five cron fields or a nickname"],
  ["an empty cron", second('{ cron: "  " }'), "Expected five cron fields or a nickname"],
  ["four fields", second('{ cron: "* * * *" }'), "Expected five cron fields or a nickname"],
  ["six fields", second('{ cron: "0 * * * * *" }'), "Expected five cron fields or a nickname"],
  ["seven fields", second('{ cron: "0 0 * * * * 2030" }'), "Expected five cron fields or a nickname"],
  ["@reboot", second('{ cron: "@reboot" }'), "Expected five cron fields or a nickname"],
  ["an unknown nickname", second('{ cron: "@every" }'), "Expected five cron fields or a nickname"],
  ["a minute out of range", second('{ cron: "61 * * * *" }'), "The cron expression is not valid"],
  ["a name croner does not know", second('{ cron: "0 0 * * FUNDAY" }'), "The cron expression is not valid"],
  ["a time that never comes", second('{ cron: "0 0 31 2 *" }'), "The cron expression never matches"],
])("start-up fails for a schedule trigger with %s, naming the workflow and the index", async (_, files, problem) => {
  const { opened, inference } = await open(files);
  await expect(opened).rejects.toBeInstanceOf(QuasitError);
  await expect(opened).rejects.toMatchObject({ code: codes.invalid, message: "Trigger 1 of flow: " + problem });
  expect(inference).not.toHaveBeenCalled();
});

test("start-up fails for a schedule trigger on a workflow whose input declares no items", async () => {
  const { opened } = await open({
    ...triggerFiles({}),
    "workflows/flow/task.yaml": fakeTask("flow", {
      input: "{ type: object, properties: { item: {} } }",
      extra: 'triggers: [{ source: schedule, with: { cron: "* * * * *" } }]',
    }),
    "workflows/flow/task.md": "Handle.\n",
  });
  await expect(opened).rejects.toMatchObject({
    code: codes.invalid,
    message: "Trigger 0 of flow: The input schema declares no items property",
  });
});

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
])("start-up accepts %j", async cron => {
  const { opened } = await open(scheduled(`{ cron: "${cron}", timezone: Europe/Stockholm }`));
  const server = await opened;
  await server.close({ graceMs: 0 });
  expect(server.triggers).toBe(1);
});

test("the source schedule is the builtin one even when the workspace has a task of that name", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  const t = await scheduleServer({ ...scheduled('{ cron: "* * * * *" }'), ...scheduleTask });
  await vi.advanceTimersByTimeAsync(30000);
  await t.settle();
  expect(t.times()).toEqual(["2027-01-01T00:01:00.000Z"]);
  expect(t.calls("schedule")).toBe(0);
});
