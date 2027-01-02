import { expect, test } from "vitest";

import { affectedText } from "../../../src/connections/page/affected.js";
import type { NamedTask } from "../../../src/saved/members.js";
import { automationOf } from "../../support/settings-api.js";

const calling = (kind: "connection" | "task", id: string) =>
  ({ tools: [{ target: { kind, id } }] }) as unknown as NamedTask;

test("a broken connection affects the automations of each task that reaches it", () => {
  const tasks = new Map(
    Object.entries({
      caller: calling("task", "user"),
      user: calling("connection", "mail"),
      other: calling("task", "x"),
    }),
  );
  const automations = [
    automationOf({ name: "csat", taskId: "caller", enabled: true }),
    automationOf({ name: "weekly", taskId: "user" }),
    automationOf({ name: "idle", taskId: "other" }),
  ];
  expect(affectedText(automations, tasks, "mail")).toBe("csat (on), weekly (off)");
  expect(affectedText(automations, tasks, "crm")).toBeUndefined();
});
