import { expect, test } from "vitest";

import type { JsonObject } from "@quasit/core";

import { call } from "./api-workspace.js";
import {
  fakeTask,
  itemsOutput,
  named,
  settingsFile,
  settingsOf,
  triggerFiles,
  triggerServer,
  workflow,
} from "./trigger-workspace.js";

/** The source `claim`, the task `flow` that takes items, and tasks that break one rule each. */
const files = {
  ...triggerFiles({ flow: "[]" }),
  "tasks/bare/task.yaml": fakeTask("bare"),
  "tasks/bare/task.md": "Handle.\n",
  "tasks/plain/task.yaml": fakeTask("plain"),
  "tasks/plain/task.md": "Claim.\n",
  "tasks/strict/task.yaml": fakeTask("strict", {
    input:
      "{ type: object, properties: { items: { type: array }, mode: { enum: [quick, full] } }, required: [items, mode] }",
  }),
  "tasks/strict/task.md": "Handle.\n",
  "tasks/schedule/task.yaml": fakeTask("schedule", { output: itemsOutput }),
  "tasks/schedule/task.md": "Claim.\n",
};

const claim = { source: "claim", every: 60 };
const flow = (trigger: JsonObject, extra: JsonObject = {}) => workflow("checked", "flow", trigger, extra);
const cron = (settings: JsonObject, extra: JsonObject = {}) => flow({ source: "schedule", with: settings, ...extra });
const at = "/settings/workflows/1";

/** What a case names, the workflow, the field under its path that breaks a rule, the rule's code and the rule. */
type Case = [string, JsonObject, string, string, string];

test.each<Case>([
  ["an unknown task", workflow("checked", "missing", claim), "/task", "unknown_task", "Unknown task"],
  [
    "a task whose input declares no items",
    workflow("checked", "bare", claim),
    "/task",
    "input_without_items",
    "The input schema of the task declares no items property",
  ],
  [
    "fixed items",
    flow(claim, { input: { items: [1] } }),
    "/input",
    "input_holds_items",
    "The fixed input holds items, which only the trigger supplies",
  ],
  [
    "fixed input the task's schema rejects",
    workflow("checked", "strict", claim, { input: { mode: "slow" } }),
    "/input",
    "input_refused",
    "The input schema of the task refuses the fixed input",
  ],
  [
    "a required property the fixed input leaves out",
    workflow("checked", "strict", claim),
    "/input",
    "input_incomplete",
    "The input schema of the task requires a property the input does not fix",
  ],
  [
    "an unknown source",
    flow({ source: "missing", every: 60 }),
    "/trigger/source",
    "unknown_source",
    "Unknown source task",
  ],
  [
    "a source whose output declares no items",
    flow({ source: "plain", every: 60 }),
    "/trigger/source",
    "source_without_items",
    "The output schema of the source task declares no items array",
  ],
  [
    "a task source without every",
    flow({ source: "claim" }),
    "/trigger/every",
    "every_missing",
    "A task source needs every",
  ],
  [
    "a schedule with every",
    cron({ cron: "* * * * *" }, { every: 60 }),
    "/trigger/every",
    "every_unexpected",
    "A schedule takes no every",
  ],
  [
    "an unknown schedule setting",
    cron({ cron: "* * * * *", zone: "UTC" }),
    "/trigger/with",
    "schedule_invalid",
    "Unknown schedule setting",
  ],
  ["a schedule with no cron", cron({}), "/trigger/with/cron", "schedule_invalid", "Expected a cron expression as text"],
  ...(
    [
      ["a numeric cron", { cron: 5 }, "/cron", "Expected a cron expression as text"],
      ["an empty time zone", { cron: "* * * * *", timezone: "" }, "/timezone", "Expected a known time zone name"],
      ["a numeric time zone", { cron: "* * * * *", timezone: 5 }, "/timezone", "Expected a known time zone name"],
      [
        "an unknown time zone",
        { cron: "* * * * *", timezone: "Mars/Olympus" },
        "/timezone",
        "Expected a known time zone name",
      ],
      ["an ISO date", { cron: "2030-01-01T00:00:00" }, "/cron", "Expected five cron fields or a nickname"],
      [
        "a date in five words",
        { cron: "Tue Jan 01 2030 00:00:00" },
        "/cron",
        "Expected five cron fields or a nickname",
      ],
      ["a colon in a field", { cron: "0 12:30 * * *" }, "/cron", "Expected five cron fields or a nickname"],
      ["an empty cron", { cron: "  " }, "/cron", "Expected five cron fields or a nickname"],
      ["four fields", { cron: "* * * *" }, "/cron", "Expected five cron fields or a nickname"],
      ["six fields", { cron: "0 * * * * *" }, "/cron", "Expected five cron fields or a nickname"],
      ["seven fields", { cron: "0 0 * * * * 2030" }, "/cron", "Expected five cron fields or a nickname"],
      ["@reboot", { cron: "@reboot" }, "/cron", "Expected five cron fields or a nickname"],
      ["an unknown nickname", { cron: "@every" }, "/cron", "Expected five cron fields or a nickname"],
      ["a minute out of range", { cron: "61 * * * *" }, "/cron", "The cron expression is not valid"],
      ["a name croner does not know", { cron: "0 0 * * FUNDAY" }, "/cron", "The cron expression is not valid"],
      ["a time that never comes", { cron: "0 0 31 2 *" }, "/cron", "The cron expression never matches"],
    ] as const
  ).map(([what, settings, field, rule]): Case => [
    "a schedule with " + what,
    cron(settings),
    "/trigger/with" + field,
    "schedule_invalid",
    rule,
  ]),
])(
  "a workflow with %s is refused when set and broken at start-up, at its path, quoting no value",
  async (_, sent, field, code, rule) => {
    const message = `${rule} at ${at}${field}`;
    const sound = workflow("sound", "flow", claim);
    const t = await triggerServer({ ...files, [settingsFile]: settingsOf([sound, sent]) }, { api: true });
    const port = t.server.apiPort ?? 0;
    const started = await call(port, "GET", "/settings");
    expect(started.json).toMatchObject({ version: 1, problems: [{ path: at + field, code, message }] });
    expect(t.entries).toEqual([{ level: "error", msg: "workflow broken", ...named("checked"), code }]);
    const cleared = await t.put([sound]);
    expect([cleared.status, cleared.json]).toMatchObject([200, { version: 2, problems: [] }]);
    const refused = await t.put([sound, sent]);
    expect([refused.status, refused.json]).toEqual([400, { code: "invalid", message }]);
    expect(t.entries).toContainEqual({ level: "error", msg: "settings refused", code: "invalid", reason: message });
    expect((await call(port, "GET", "/settings")).json).toMatchObject({ version: 2 });
    // The same workflow disabled is checked for its shape alone, and stored.
    const disabled = await t.put([sound, { ...sent, enabled: false }]);
    expect([disabled.status, disabled.json]).toMatchObject([200, { version: 3, problems: [] }]);
  },
);

test("fixed input that the task's schema accepts and that fixes each required property is stored", async () => {
  const t = await triggerServer(files, { api: true });
  const sent = workflow(
    "checked",
    "strict",
    { source: "schedule", with: { cron: "@hourly" } },
    { input: { mode: "quick" } },
  );
  const stored = await t.put([sent]);
  expect([stored.status, stored.json]).toEqual([
    200,
    { version: 2, settings: { workflows: [sent], connections: {}, server: {} }, problems: [] },
  ]);
});

test("a disabled workflow is still refused for its shape, and problems is no field of the document", async () => {
  const t = await triggerServer(files, { api: true });
  const port = t.server.apiPort ?? 0;
  const bad = await t.put([workflow("checked", "flow", { source: "claim", every: 0 }, { enabled: false })]);
  expect(bad.status).toBe(400);
  const body = JSON.stringify({ version: 1, settings: { workflows: [], problems: [] } });
  expect((await call(port, "PUT", "/settings", body)).status).toBe(400);
  expect((await call(port, "GET", "/settings")).json).toMatchObject({ version: 1 });
});
