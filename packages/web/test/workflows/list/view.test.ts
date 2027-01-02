import { expect, onTestFinished, test, vi } from "vitest";

import type { SavedWorkspace } from "@quasit/api/internal";

import { markup, textOf } from "../../support/markup.js";
import { workspaceOf } from "../../support/saved-api.js";
import { openedSettings, publishedTasks, unreadWorkspace, workflowOf } from "../../support/settings-api.js";

test("a list of workflows that could not be read tells it once", async () => {
  await unreadWorkspace();
  const { WorkflowList } = await import("../../../src/workflows/list/view.js");
  const html = markup(WorkflowList, { active: true, set: undefined });
  expect(html.match(/role="alert"/g)).toHaveLength(1);
});

test.each<[SavedWorkspace["runs"], RegExp]>([
  [{ state: "running" }, /^ Workflows New workflow Sets .*@daily , UTC Next: /],
  [
    { state: "held", reason: "no_headroom" },
    /^ Workflows New workflow No run is carried out\. A run was taken up 100 times .*@daily , UTC (?!Next)/,
  ],
])("the list of a server whose runs are %j tells that and when each runs next", async (runs, text) => {
  const ready = { workflowId: "w1", enabled: true, isReady: true, blockers: [], omitted: 0 };
  const schedule = { next: [{ at: Date.now() + 60_000 }] };
  await openedSettings({ workflows: [workflowOf({ enabled: true })] }, undefined, {
    ...publishedTasks({}),
    "/v2/workspace": () => Response.json(workspaceOf({}, { runs })),
    "/v2/workflows/state": () => Response.json({ activationId: "a1", workflows: [{ ...ready, schedule }] }),
  });
  const { workflowStates } = await import("../../../src/notifications/workflow-states.js");
  const { WorkflowList } = await import("../../../src/workflows/list/view.js");
  onTestFinished(workflowStates.subscribe(() => undefined));
  await vi.waitFor(() => {
    expect(workflowStates.snapshot().value).toBeDefined();
  });
  expect(textOf(markup(WorkflowList, { active: false, set: undefined }))).toMatch(text);
});
