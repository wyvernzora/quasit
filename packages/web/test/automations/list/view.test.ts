import { expect, onTestFinished, test, vi } from "vitest";

import type { SavedWorkspace } from "@quasit/api/internal";

import { markup, textOf } from "../../support/markup.js";
import { workspaceOf } from "../../support/saved-api.js";
import { openedSettings, publishedTasks, unreadWorkspace, automationOf } from "../../support/settings-api.js";

test("a list of automations that could not be read tells it once", async () => {
  await unreadWorkspace();
  const { AutomationList } = await import("../../../src/automations/list/view.js");
  const html = markup(AutomationList, { active: true, set: undefined });
  expect(html.match(/role="alert"/g)).toHaveLength(1);
});

test.each<[SavedWorkspace["runs"], RegExp]>([
  [{ state: "running" }, /^ Automations New automation Sets .*@daily , UTC Next: /],
  [
    { state: "held", reason: "no_headroom" },
    /^ Automations New automation No run is carried out\. A run was taken up 100 times .*@daily , UTC (?!Next)/,
  ],
])("the list of a server whose runs are %j tells that and when each runs next", async (runs, text) => {
  const ready = { automationId: "w1", enabled: true, isReady: true, blockers: [], omitted: 0 };
  const schedule = { next: [{ at: Date.now() + 60_000 }] };
  await openedSettings({ automations: [automationOf({ enabled: true })] }, undefined, {
    ...publishedTasks({}),
    "/v2/workspace": () => Response.json(workspaceOf({}, { runs })),
    "/v2/automations/state": () => Response.json({ activationId: "a1", automations: [{ ...ready, schedule }] }),
  });
  const { automationStates } = await import("../../../src/notifications/automation-states.js");
  const { AutomationList } = await import("../../../src/automations/list/view.js");
  onTestFinished(automationStates.subscribe(() => undefined));
  await vi.waitFor(() => {
    expect(automationStates.snapshot().value).toBeDefined();
  });
  expect(textOf(markup(AutomationList, { active: false, set: undefined }))).toMatch(text);
});
