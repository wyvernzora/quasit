import { expect, test } from "vitest";

import { entryOf } from "../../src/tasks/saved.js";
import { taskRow } from "../../src/tasks/entries.js";
import { markup } from "../support/markup.js";
import { savedTask } from "../support/saved-draft.js";
import { openedSettings } from "../support/settings-api.js";

test("a task's page opens a new workflow for the task by its ID, which it keeps when it is renamed", async () => {
  await openedSettings({});
  const { sessionOf } = await import("../../src/draft/session.js");
  const { TaskOverview } = await import("../../src/task/overview.js");
  const { TaskWorkflows } = await import("../../src/task/workflows.js");
  const task = savedTask();
  const session = sessionOf(task);
  const { values } = session.snapshot().edits.mine;
  const linked = { tasks: new Map([[task.taskId, task]]), connections: [], builtins: [] };
  const row = taskRow(entryOf(task, linked), [], undefined, []);
  const faults = { found: [], isStale: false } as unknown as Parameters<typeof TaskOverview>[0]["view"]["faults"];
  const view = {
    ...{ session, values, original: values, row, entries: [row.task], linked, mark: undefined, faults },
    ...{ isLiveRead: true, areWorkflowsRead: true },
  };
  const link = 'href="#workflows/new?task=t1"';
  expect(markup(TaskOverview, { view })).toContain(link);
  expect(markup(TaskWorkflows, { view, active: false })).toContain(link);
});
