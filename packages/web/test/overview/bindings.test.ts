import { expect, test } from "vitest";

import { bindingText, cut, inputText, starterText, starts } from "../../src/overview/bindings.js";
import type { Workflow } from "../../src/settings/document.js";
import { type TaskEntry, taskRows } from "../../src/tasks/entries.js";
import { settingsOf } from "../support/settings.js";

const tasks: TaskEntry[] = [
  { name: "support/classify", driver: "inference", description: "", path: "tasks/support/classify", tools: [] },
  { name: "support/lookup", driver: "typescript", description: "", path: "tasks/support/lookup", tools: [] },
];

test("a binding names its target, and its alias only when that is not the target's last segment", () => {
  expect(bindingText({ alias: "lookup", target: "support/lookup" }, tasks)).toEqual({
    target: "support/lookup",
    kind: "Task",
    task: "support/lookup",
  });
  expect(bindingText({ alias: "classify-it", target: "support/classify" }, tasks)).toEqual({
    target: "support/classify",
    alias: "classify-it",
    kind: "Prompt task",
    task: "support/classify",
  });
});

test("a binding of a task that does not load says so in place of its kind, and still leads to it", () => {
  const broken = { name: "support/sort", description: "Invalid YAML", path: "tasks/support/sort", tools: [] };
  expect(bindingText({ alias: "sort", target: "support/sort" }, [...tasks, broken])).toEqual({
    target: "support/sort",
    kind: "Does not load",
    task: "support/sort",
  });
});

test("a binding of anything but a task is a tool of its namespace, with its pinned properties", () => {
  expect(
    bindingText({ alias: "add_comment", target: "helpdesk/add_comment", pinned: ["channel", "tone"] }, tasks),
  ).toEqual({
    target: "helpdesk/add_comment",
    kind: "Tool, helpdesk",
    pinned: "Pinned: channel, tone",
  });
  expect(bindingText({ alias: "clock", target: "clock", pinned: [] }, tasks)).toEqual({
    target: "clock",
    kind: "Tool",
  });
  expect(bindingText({ alias: "read", target: "files/deep/read" }, tasks)).toEqual({
    target: "files/deep/read",
    kind: "Tool, files",
  });
});

test("a group shows eight boxes and how many more, or all of them when asked", () => {
  const items = Array.from({ length: 11 }, (_, index) => index);
  expect(cut(items, false)).toEqual({ shown: [0, 1, 2, 3, 4, 5, 6, 7], hidden: 3 });
  expect(cut(items, true)).toEqual({ shown: items, hidden: 0 });
  expect(cut(items.slice(0, 8), false)).toEqual({ shown: items.slice(0, 8), hidden: 0 });
  expect(cut(items.slice(0, 9), false)).toEqual({ shown: items.slice(0, 8), hidden: 1 });
  expect(cut([], false)).toEqual({ shown: [], hidden: 0 });
});

const workflow: Workflow = {
  id: "w-1",
  name: "sweep",
  task: "support/sweep",
  trigger: { source: "support/claim", every: 60 },
  enabled: true,
};

test("a workflow that starts the task reads as the workflows list words its trigger, after its state if it is idle", () => {
  expect(starterText({ workflow, status: "on" })).toBe("polls claim every 60 s");
  expect(starterText({ workflow, status: "off" })).toBe("Off, polls claim every 60 s");
  expect(starterText({ workflow, status: "broken" })).toBe("Broken, polls claim every 60 s");
  const daily = { ...workflow, trigger: { source: "schedule", with: { cron: "0 7 * * *" } } };
  expect(starterText({ workflow: daily, status: "on" })).toBe("0 7 * * *, UTC");
});

test("a fixed input reads as its first two fields, cut short after them", () => {
  expect(inputText(undefined)).toBe("");
  expect(inputText({})).toBe("{}");
  expect(inputText({ mode: "quick" })).toBe('mode: "quick"');
  expect(inputText({ mode: "quick", limit: 5 })).toBe('mode: "quick", limit: 5');
  expect(inputText({ mode: "quick", limit: 5, dry: true })).toBe('mode: "quick", limit: 5, …');
  expect(inputText({ filter: { open: true }, tags: ["a"] })).toBe('filter: {…}, tags: ["a"]');
});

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
