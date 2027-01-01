import { expect, test } from "vitest";

import { starts } from "../../src/overview/bindings.js";
import type { Workflow } from "../../src/settings/document.js";
import { type TaskEntry, taskRows } from "../../src/tasks/entries.js";
import { settingsOf } from "../support/settings.js";

const workflow: Workflow = {
  id: "w-1",
  name: "sweep",
  task: "support/sweep",
  trigger: { source: "support/claim", every: 60 },
  enabled: true,
};

test("what starts a task on its page are the facts of its row: pollers and the failure settings count too", () => {
  const entry = (name: string): TaskEntry => ({
    name,
    driver: "typescript",
    description: "",
    path: "tasks/" + name,
    tools: [],
  });
  const poller = { ...workflow, id: "w-2", name: "claim", task: "support/route" };
  const settings = settingsOf({ workflows: [workflow, poller], server: { onFailure: "support/notify" } });
  const [sweep, claim, notify, idle] = taskRows(
    ["support/sweep", "support/claim", "support/notify", "support/idle"].map(entry),
    settings,
    [],
  );
  expect(sweep && starts(sweep).map(start => Object.keys(start)[0])).toEqual(["workflow"]);
  expect(claim && starts(claim)).toEqual([
    { poller: { workflow, status: "on" } },
    { poller: { workflow: poller, status: "on" } },
  ]);
  expect(notify && starts(notify)).toEqual([{ told: true }]);
  expect(idle && starts(idle)).toEqual([]);
});

test("a workflow that starts the task and polls it too is drawn once, as one that polls it", () => {
  const entry: TaskEntry = {
    name: "support/loop",
    driver: "typescript",
    description: "",
    path: "tasks/support/loop",
    tools: [],
  };
  const both = { ...workflow, task: "support/loop", trigger: { source: "support/loop", every: 60 } };
  const [loop] = taskRows([entry], settingsOf({ workflows: [both] }), []);
  expect(loop && starts(loop)).toEqual([{ poller: { workflow: both, status: "on" } }]);
  expect(loop?.started).toEqual(["sweep (polls)"]);
});
