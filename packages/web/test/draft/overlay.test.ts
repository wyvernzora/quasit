import { expect, test } from "vitest";

import { changedTasks, overlayBody } from "../../src/draft/overlay.js";

/** A draft that changes each of `paths`, deleting none. */
const changes = (...paths: string[]) => new Map(paths.map(path => [path, "changed"]));

const taskPaths = ["tasks/helpdesk/triage", "tasks/helpdesk/triage/notes", "tasks/billing", "tasks/quiet"];

test("the menu lists each task that owns changed files, nested ones apart, and the files no task owns", () => {
  const files = changes(
    "tasks/helpdesk/triage/task.ts",
    "tasks/helpdesk/triage/notes/task.ts",
    "tasks/helpdesk/triage/notes/task.yaml",
    "tasks/billing/task.md",
    "tasks/billing-old/task.ts",
    "cases/x.json",
  );
  expect(changedTasks(files, taskPaths)).toEqual({
    rows: [
      { name: "billing", count: 1 },
      { name: "helpdesk/triage", count: 1 },
      { name: "helpdesk/triage/notes", count: 2 },
    ],
    other: 2,
  });
});

test("a task the draft writes or deletes has its row by its directory's name also while none was read there", () => {
  const files = new Map([
    ["tasks/b/task.yaml", "{"],
    ["tasks/ops/c/task.yaml", null],
  ]);
  expect(changedTasks(files, []).rows.map(({ name }) => name)).toEqual(["b", "ops/c"]);
});

test("a task the draft adds owns its files apart from the task that holds it, with its own row", () => {
  const files = new Map([
    ["tasks/billing/task.ts", "b"],
    ["tasks/billing/refunds/task.yaml", "driver: typescript"],
    ["tasks/billing/refunds/task.ts", "r"],
  ]);
  expect(changedTasks(files, taskPaths)).toEqual({
    rows: [
      { name: "billing", count: 1 },
      { name: "billing/refunds", count: 2 },
    ],
    other: 0,
  });
});

test("the files of the draft are sent only when it changes any, those it deletes and odd names included", () => {
  expect(overlayBody(new Map())).toEqual({});
  const body = overlayBody(
    new Map([
      ["__proto__", "p"],
      ["constructor", null],
    ]),
  );
  expect(JSON.stringify(body)).toBe('{"overlay":{"__proto__":"p","constructor":null}}');
});
