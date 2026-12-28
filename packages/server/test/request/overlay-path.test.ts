import { expect, test } from "vitest";

import { parseOverlay } from "@quasit/catalog";
import { overlayPath } from "@quasit/client";
import { taskFormats } from "@quasit/server";

const deep = (count: number) =>
  "tasks/" + Array.from({ length: count }, (_, at) => "d" + String(at)).join("/") + "/task.ts";

/** Whether the server's catalog takes the path in an overlay. */
function accepted(path: string) {
  try {
    parseOverlay({ [path]: path.endsWith(".json") ? "{}" : "description: x\n" }, taskFormats);
    return true;
  } catch {
    return false;
  }
}

// The client names the task files of the server's drivers itself, for the catalog's rule. Each path is judged by both.
test.each([
  ["tasks/a/task.yaml", true],
  ["tasks/a/task.ts", true],
  ["tasks/a/b/task.md", true],
  ["tasks/a.b/_c/-d/task.ts", true],
  [deep(32), true],
  ["tasks/" + "a".repeat(1010) + "/task.ts", true],
  ["tasks/" + "a".repeat(1011) + "/task.ts", false],
  [deep(33), false],
  ["tasks/task.yaml", false],
  ["tasks/a/README.md", false],
  ["tasks/a/types.d.ts", false],
  ["tasks/a/cases/task.ts", false],
  ["tasks/cases/task.yaml", false],
  ["tasks/a/cases/b/task.yaml", false],
  ["tasks/a/cases/one.json", true],
  ["tasks/a/b/cases/t-1_x.json", true],
  ["tasks/a/cases/One.json", false],
  ["tasks/a/cases/one.txt", false],
  ["tasks/a/cases/b/one.json", false],
  ["tasks/cases/one.json", false],
  ["workflows/a/task.md", false],
  ["quasit.yaml", false],
  ["mounts.yaml", false],
  ["connections.yaml", false],
  ["vendor/tasks/a/task.ts", false],
  ["tasks/.a/task.ts", false],
  ["tasks/a b/task.ts", false],
  ["tasks/../a/task.ts", false],
  ["tasks//a/task.ts", false],
  ["/tasks/a/task.ts", false],
  ["tasks/a\\b/task.ts", false],
])("the overlay path %s is %s for the client and the catalog alike", (path, expected) => {
  expect([overlayPath(path), accepted(path)]).toEqual([expected, expected]);
});
