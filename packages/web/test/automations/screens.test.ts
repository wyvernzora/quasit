import { expect, test } from "vitest";

import { markup, textOf } from "../support/markup.js";
import { openedSettings, automationOf } from "../support/settings-api.js";

test("what was typed for an automation that is deleted elsewhere is kept until its user drops it", async () => {
  await openedSettings({ automations: [] });
  const { formOf } = await import("../../src/automation/config/form.js");
  const { typedForm } = await import("../../src/automation/page.js");
  const { AutomationScreens } = await import("../../src/automations/screens.js");
  const shown = () =>
    markup(AutomationScreens, { active: false, at: { view: "automations", id: "w1", wfTab: "config" } });
  expect(textOf(shown())).toContain("No such automation");
  typedForm.hold({ key: "w1", value: { ...formOf(automationOf()), name: "typed" } });
  expect(textOf(shown())).toContain("nightly was deleted on the server");
  expect(shown()).toContain('value="typed"');
  expect(textOf(shown())).not.toContain("applies now");
});
