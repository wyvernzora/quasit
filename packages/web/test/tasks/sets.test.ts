import { expect, test } from "vitest";

import { setCounts, setOf, setText, shortName } from "../../src/tasks/sets.js";

test("a task is in the set that its name starts with, or in the default set", () => {
  const parts = (name: string) => [setOf(name), shortName(name)];
  expect(["support/sweep-tickets", "heartbeat"].map(parts)).toEqual([
    ["support", "sweep-tickets"],
    ["", "heartbeat"],
  ]);
});

test("the sets are those that something is in, by name and Default last, each with how many are in it", () => {
  const counts = (...sets: string[]) => setCounts(sets).map(({ set, count }) => [setText(set), count]);
  expect(counts("", "ops", "Mail", "ops-old", "", "ops")).toEqual([
    ["Mail", 1],
    ["ops", 2],
    ["ops-old", 1],
    ["Default", 2],
  ]);
  expect(counts("ops")).toEqual([["ops", 1]]);
});
