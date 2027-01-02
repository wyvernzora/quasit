import { expect, test } from "vitest";

import type { LiveTasks } from "../../../src/automations/live/entries.js";
import { newForm } from "../../../src/automation/config/drafts.js";
import { automationOf } from "../../../src/automation/config/form.js";

const items = JSON.stringify({ type: "object", properties: { items: { type: "array" } } });
const taskOf = (taskId: string, name: string, schemas: object) =>
  [taskId, { taskId, name, inputSchemaText: "{}", outputSchemaText: "{}", ...schemas }] as const;
const tasks = new Map([
  taskOf("t1", "a/claim", { outputSchemaText: items }),
  taskOf("t2", "reporting/post-digest", { inputSchemaText: items, setId: "s1" }),
]) as unknown as LiveTasks;
const none = { input: undefined, settings: undefined };

test("a new automation is in the set of the task it was opened with and starts it daily, and as a poll it polls every 60 seconds", () => {
  const form = newForm("t2", tasks);
  const shared = { name: "post-digest-schedule", taskId: "t2", input: {} };
  const producer = { kind: "schedule", cron: "@daily", timezone: "UTC" };
  expect(form.set).toEqual({ setId: "s1" });
  expect(automationOf(form, none).automation).toEqual({ ...shared, producer });
  const polled = { kind: "poll", taskId: "t1", everyMs: 60_000, settings: {} };
  expect(automationOf({ ...form, kind: "poll" }, none).automation).toEqual({ ...shared, producer: polled });
  expect(newForm(undefined, tasks)).toMatchObject({ name: "", task: "t2" });
  expect(newForm("", tasks)).toMatchObject({ name: "", task: "" });
});
