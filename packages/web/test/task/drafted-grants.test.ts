import { expect, test } from "vitest";

import { boundBy, draftedGrants } from "../../src/task/drafted-grants.js";
import type { TaskEntry } from "../../src/tasks/entries.js";
import { answerOf, taskAt } from "../support/fake-tasks.js";

const calls = (name: string, ...tools: TaskEntry["tools"]) => ({ ...taskAt("tasks/" + name), tools });
const find = { alias: "find", target: "crm/find" };
const note = { alias: "note", target: "kv/set" };
const manifest = (tools: string) => "driver: typescript\n" + tools;
const draftOf = (files: Record<string, string | null>) => new Map(Object.entries(files));

test("a task binds what the draft's text of its file does, whatever the list of tasks has", () => {
  const tasks = [calls("ops/a", find), calls("ops/b", find), calls("ops/c")];
  const files = draftOf({
    "tasks/ops/a/task.yaml": manifest(
      "tools:\n  - { alias: search, target: crm/find }\n  - alias: note\n    target: kv/set\n    with: { namespace: a, mode: b }\n",
    ),
    "tasks/ops/b/task.yaml": manifest(""),
    "tasks/ops/c/task.yaml": manifest("tools:\n  - { alias: a, target: ops/a }\n  - { alias: a, target: ops/b }\n"),
  });
  expect(draftedGrants(tasks, files, answerOf(tasks)).map(({ tools }) => tools)).toEqual([
    [
      { alias: "search", target: "crm/find" },
      { ...note, pinned: ["mode", "namespace"] },
    ],
    [],
    [
      { alias: "a", target: "ops/a" },
      { alias: "a", target: "ops/b" },
    ],
  ]);
});

test("a file the draft does not hold binds what Published lists, though the list still has the draft that was", () => {
  const listed = [calls("ops/a"), calls("ops/new", note)];
  const published = answerOf([calls("ops/a", find)]);
  const files = draftOf({ "tasks/ops/a/task.ts": "changed" });
  expect(draftedGrants(listed, files, published)).toEqual([calls("ops/a", find), calls("ops/new", note)]);
  expect(draftedGrants(listed, files, undefined)).toEqual(listed);
});

test("a file that cannot be read keeps what the list has, and a task that does not load is left as listed", () => {
  const broken: TaskEntry = { name: "ops/b", description: "Broken", path: "tasks/ops/b", tools: [] };
  const listed = [calls("ops/a", find), broken];
  const texts = { "tasks/ops/b/task.yaml": manifest("tools:\n  - { alias: note, target: kv/set }\n") };
  for (const unread of ["tools: [", "tools: none\n"]) {
    const files = draftOf({ ...texts, "tasks/ops/a/task.yaml": unread });
    expect(draftedGrants(listed, files, answerOf([]))).toEqual(listed);
  }
});

test("a task whose file is read binds what that text does, whatever the list has", () => {
  const listed = calls("ops/a", { alias: "x", target: "ops/old" });
  const text = manifest("tools:\n  - { alias: x, target: ops/real }\n");
  expect(boundBy(listed, text)).toEqual(calls("ops/a", { alias: "x", target: "ops/real" }));
  const broken: TaskEntry = { name: "ops/b", description: "Broken", path: "tasks/ops/b", tools: [] };
  expect(boundBy(broken, text)).toBe(broken);
  for (const unread of [undefined, null, "tools: ["]) {
    expect(boundBy(listed, unread)).toBe(listed);
  }
});

test("a `with` that is no mapping pins nothing", () => {
  const text = manifest("tools:\n  - { alias: x, target: kv/set, with: [a, b] }\n");
  expect(boundBy(calls("ops/a"), text).tools).toEqual([{ alias: "x", target: "kv/set" }]);
});
