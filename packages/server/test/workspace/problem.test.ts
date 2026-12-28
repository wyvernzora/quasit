import { expect, test } from "vitest";

import { codes, QuasitError } from "@quasit/core";

import { deployedTasks } from "../../src/workspace/problem.js";

/** The message of the workspace problem for a refusal `message` over the working tree at `workspace`. */
async function problem(workspace: string, message: string) {
  const refused = () => Promise.reject(new QuasitError(codes.invalid, message));
  return (await deployedTasks(refused, workspace)).problem?.message;
}

test("a root is cut only where it begins a path, never inside a name that holds it", async () => {
  expect(await problem("/a", "/a/tasks/data/a/task.yaml: Expected an object at /input/a/type")).toBe(
    "tasks/data/a/task.yaml: Expected an object at /input/a/type",
  );
});

test("a directory named like the root's last segment keeps its name", async () => {
  expect(
    await problem(
      "/workspace",
      "/workspace/tasks/workspace/x/task.yaml: Symlink not allowed: /workspace/tasks/workspace/x",
    ),
  ).toBe("tasks/workspace/x/task.yaml: Symlink not allowed: tasks/workspace/x");
});

test("a root after a quote is cut too", async () => {
  expect(await problem("/a", "/a/tasks: ENOENT: no such file or directory, realpath '/a/tasks'")).toBe(
    "tasks: ENOENT: no such file or directory, realpath 'tasks'",
  );
});
