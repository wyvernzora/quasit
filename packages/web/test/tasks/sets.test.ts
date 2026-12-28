import { expect, test } from "vitest";

import { emptyText, inSet, pathOrder, readFailure, setOf, setTile, shortName, taskSets } from "../../src/tasks/sets.js";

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

test("the sets are every prefix of the tasks' sets, in order, each counting its sub-sets' tasks", () => {
  const names = [
    "support/triage/rules/match",
    "support/triage/assign",
    "ops/digest",
    "support/triage/rules/x",
    "heartbeat",
  ];
  expect(taskSets(names)).toEqual([
    { set: "ops", leaf: "ops", depth: 1, count: 1 },
    { set: "support", leaf: "support", depth: 1, count: 3 },
    { set: "support/triage", leaf: "triage", depth: 2, count: 3 },
    { set: "support/triage/rules", leaf: "rules", depth: 3, count: 2 },
  ]);
  expect(taskSets(["heartbeat"])).toEqual([]);
});

test("a set's sub-sets follow it, before a set whose name only starts with its name", () => {
  expect(taskSets(["a-foo/x", "a/b/x", "a/x", "a/c/x"]).map(({ set }) => set)).toEqual(["a", "a/b", "a/c", "a-foo"]);
  expect(["b", "a/b", "a-b", "a"].sort(pathOrder)).toEqual(["a", "a/b", "a-b", "b"]);
  // By the alphabet, not by code unit, where every capital letter comes before every small one.
  expect(["b", "B", "a", "A/b"].sort(pathOrder)).toEqual(["a", "A/b", "b", "B"]);
  expect(["sets/b", "Sets/a", "sets/A"].sort(pathOrder)).toEqual(["sets/A", "sets/b", "Sets/a"]);
});

test("a set's tile is its last segment's first two letters on one of four colours, the same on every call", () => {
  expect(setTile("helpdesk/triage")).toEqual({ monogram: "Tr", colour: "#1F4FD1" });
  expect(setTile("reporting")).toEqual({ monogram: "Re", colour: "#2E6B4F" });
  expect(setTile("support/rules")).toEqual({ monogram: "Ru", colour: "#8A4500" });
  expect(setTile("fixture")).toEqual({ monogram: "Fi", colour: "#4A525D" });
  expect(setTile("support/rules")).toEqual(setTile("support/rules"));
});

test("a set's tile colour depends only on its top set", () => {
  expect(setTile("support/a").colour).toBe(setTile("support").colour);
  expect(setTile("support/b/c").colour).toBe(setTile("support").colour);
  expect(setTile("fixture/rules").colour).toBe(setTile("fixture").colour);
  expect(setTile("fixture/rules").colour).not.toBe(setTile("support/rules").colour);
});

test("an empty list says nothing in the set matches, or across all tasks that every task is in use", () => {
  expect(emptyText("ops", "unused")).toBe("Nothing in ops matches this filter.");
  expect(emptyText("ops", "started")).toBe("Nothing in ops matches this filter.");
  expect(emptyText("", "unused")).toBe("Every task is in use by a workflow or another task.");
  expect(emptyText("", "called")).toBeUndefined();
  expect(emptyText("", "started")).toBeUndefined();
  expect(emptyText("", "all")).toBeUndefined();
});

test("a failed read of the tasks says so, and that the tasks still shown may be out of date", () => {
  expect(readFailure("Service unavailable", false)).toBe("The tasks could not be read: Service unavailable");
  expect(readFailure("Service unavailable", true)).toBe(
    "The tasks could not be read: Service unavailable. The tasks shown were read before and may be out of date.",
  );
});
