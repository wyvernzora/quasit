import { expect, test } from "vitest";

import { bindingText, cut } from "../src/overview.js";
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
