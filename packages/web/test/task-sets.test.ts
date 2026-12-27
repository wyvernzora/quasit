import { expect, test } from "vitest";

import { shortName } from "../src/task-sets.js";

test("a task's short name is the last segment of its name, or the whole name with one segment", () => {
  expect(shortName("support/sweep-tickets")).toBe("sweep-tickets");
  expect(shortName("a/b/c")).toBe("c");
  expect(shortName("heartbeat")).toBe("heartbeat");
});
