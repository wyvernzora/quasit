import { expect, test } from "vitest";

import { markup, textOf } from "../support/markup.js";
import { openedSettings, workflowOf } from "../support/settings-api.js";

test("what was typed for a workflow that is deleted elsewhere is kept until its user drops it", async () => {
  await openedSettings({ workflows: [] });
  const { formOf } = await import("../../src/workflow/config/form.js");
  const { typedForm } = await import("../../src/workflow/page.js");
  const { WorkflowScreens } = await import("../../src/workflows/screens.js");
  const shown = () => markup(WorkflowScreens, { active: false, at: { view: "workflows", id: "w1", wfTab: "config" } });
  expect(textOf(shown())).toContain("No such workflow");
  typedForm.hold({ key: "w1", value: { ...formOf(workflowOf()), name: "typed" } });
  expect(textOf(shown())).toContain("nightly was deleted on the server");
  expect(shown()).toContain('value="typed"');
  expect(textOf(shown())).not.toContain("applies now");
});
