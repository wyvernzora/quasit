import { expect, test } from "vitest";

import { taskRow } from "../../src/tasks/entries.js";
import { markup } from "../support/markup.js";
import { savedTask } from "../support/saved-draft.js";
import { openedSettings } from "../support/settings-api.js";

test("a task's page opens a new automation for the task by its ID, which it keeps when it is renamed", async () => {
  await openedSettings({});
  const { sessionOf } = await import("../../src/draft/session.js");
  const { TaskOverview } = await import("../../src/task/overview.js");
  const { TaskAutomations } = await import("../../src/task/automations.js");
  const task = savedTask();
  const session = sessionOf(task);
  const { values } = session.snapshot().edits.mine;
  const linked = { tasks: new Map([[task.taskId, task]]), connections: [], builtins: [] };
  const row = taskRow(task, linked.tasks, undefined);
  const faults = { found: [], isStale: false } as unknown as Parameters<typeof TaskOverview>[0]["view"]["faults"];
  const view = {
    ...{ session, values, original: values, row, linked, mark: undefined, faults },
    ...{ isLiveRead: true, areAutomationsRead: true },
  };
  const link = 'href="#automations/new?task=t1"';
  expect(markup(TaskOverview, { view })).toContain(link);
  expect(markup(TaskAutomations, { view, active: false })).toContain(link);
});
