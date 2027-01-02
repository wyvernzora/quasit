import { expect, test } from "vitest";

import { AutomationCode } from "../../src/automation/code-tab.js";
import { markup } from "../support/markup.js";
import { savedTask } from "../support/saved-draft.js";
import { automationOf } from "../support/settings-api.js";

test("the task that an automation starts is opened by its ID, since another one can have its published name", () => {
  const html = markup(AutomationCode, {
    automation: automationOf({ taskId: "t1" }),
    automations: [],
    task: savedTask(),
  });
  expect(html).toContain('href="#tasks/t1"');
});
