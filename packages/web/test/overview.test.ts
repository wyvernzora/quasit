import { expect, test } from "vitest";

import { bindingText, cut, inputText, starterText } from "../src/overview.js";
import type { Workflow } from "../src/settings.js";
import type { TaskEntry } from "../src/tasks.js";

const tasks: TaskEntry[] = [
  { name: "support/classify", driver: "inference", description: "", path: "tasks/support/classify", tools: [] },
  { name: "support/lookup", driver: "typescript", description: "", tools: [] },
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

test("a workflow that starts the task reads as its trigger, after its state when it starts nothing", () => {
  expect(starterText({ workflow, status: "on" })).toBe("polls support/claim every 60 s");
  expect(starterText({ workflow, status: "off" })).toBe("Off, polls support/claim every 60 s");
  expect(starterText({ workflow, status: "broken" })).toBe("Broken, polls support/claim every 60 s");
});

test("a fixed input reads as its first two fields, cut short after them", () => {
  expect(inputText(undefined)).toBe("");
  expect(inputText({})).toBe("{}");
  expect(inputText({ mode: "quick" })).toBe('mode: "quick"');
  expect(inputText({ mode: "quick", limit: 5 })).toBe('mode: "quick", limit: 5');
  expect(inputText({ mode: "quick", limit: 5, dry: true })).toBe('mode: "quick", limit: 5, …');
  expect(inputText({ filter: { open: true }, tags: ["a"] })).toBe('filter: {…}, tags: ["a"]');
});
