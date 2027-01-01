import { expect, test } from "vitest";

import type { SettingsAnswer, Workflow } from "../../src/settings/document.js";
import { taskWorkflowRows } from "../../src/task/workflow-rows.js";
import { settingsOf } from "../support/settings.js";

const workflow = (id: string, task: string, source = "schedule"): Workflow => ({
  id,
  name: id,
  task,
  trigger: { source },
  enabled: true,
});

const answer: SettingsAnswer = {
  version: 1,
  settings: settingsOf({
    workflows: [
      workflow("w0", "support/route"),
      workflow("w1", "support/other", "support/route"),
      workflow("w2", "support/route", "support/claim"),
      workflow("w3", "support/route", "support/route"),
      { ...workflow("w4", "support/route"), enabled: false },
    ],
  }),
  problems: [{ path: "/settings/workflows/2/trigger", code: "invalid", message: "bad" }],
};

test("the tab lists, and counts, the workflows that start the task, off or polling it too, each with its problem", () => {
  const rows = taskWorkflowRows(answer, "support/route");
  expect(rows?.map(row => row.workflow.id)).toEqual(["w0", "w2", "w3", "w4"]);
  expect(rows?.map(row => row.problem?.message)).toEqual([undefined, "bad", undefined, undefined]);
  expect(rows).toHaveLength(4);
});
