import { expect, test } from "vitest";

import type { SavedTask } from "@quasit/api/internal";

import { affectedText } from "../../../src/connections/page/affected.js";
import { workflowOf } from "../../support/settings-api.js";

const calling = (kind: "connection" | "task", id: string) =>
  ({ tools: [{ link: { target: { kind, id } } }] }) as unknown as SavedTask;

test("a broken connection affects the workflows of each task that reaches it", () => {
  const tasks = new Map(
    Object.entries({
      caller: calling("task", "user"),
      user: calling("connection", "mail"),
      other: calling("task", "x"),
    }),
  );
  const workflows = [
    workflowOf({ name: "csat", taskId: "caller", enabled: true }),
    workflowOf({ name: "weekly", taskId: "user" }),
    workflowOf({ name: "idle", taskId: "other" }),
  ];
  expect(affectedText(workflows, tasks, "mail")).toBe("csat (on), weekly (off)");
  expect(affectedText(workflows, tasks, "crm")).toBeUndefined();
});
