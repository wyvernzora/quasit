import { expect, test } from "vitest";

import { WorkflowCode } from "../../src/workflow/code-tab.js";
import { markup } from "../support/markup.js";
import { savedTask } from "../support/saved-draft.js";
import { workflowOf } from "../support/settings-api.js";

test("the task that a workflow starts is opened by its ID, since another one can have its published name", () => {
  const html = markup(WorkflowCode, { workflow: workflowOf({ taskId: "t1" }), workflows: [], task: savedTask() });
  expect(html).toContain('href="#tasks/t1"');
});
