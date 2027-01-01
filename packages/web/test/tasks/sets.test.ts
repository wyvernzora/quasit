import { expect, test } from "vitest";

import { inSet, setOf, shortName } from "../../src/tasks/sets.js";

test("a task's short name is the last segment of its name, or the whole name with one segment", () => {
  expect(shortName("support/sweep-tickets")).toBe("sweep-tickets");
  expect(shortName("a/b/c")).toBe("c");
  expect(shortName("heartbeat")).toBe("heartbeat");
});

test("a task's set is its name without the last segment, and a name with one segment is in none", () => {
  expect(setOf("support/sweep-tickets")).toBe("support");
  expect(setOf("a/b/c")).toBe("a/b");
  expect(setOf("heartbeat")).toBe("");
});

test("a task is in its set and every set above it, and all tasks are in the empty set", () => {
  expect(inSet("a/b/c", "a/b")).toBe(true);
  expect(inSet("a/b/c", "a")).toBe(true);
  expect(inSet("a/b/c", "a/b/c")).toBe(false);
  expect(inSet("ab/c", "a")).toBe(false);
  expect(inSet("heartbeat", "")).toBe(true);
  expect(inSet("a/b/c", "")).toBe(true);
  expect(inSet("ops/digest", "")).toBe(true);
  expect(inSet("heartbeat", "a")).toBe(false);
});
