import { expect, test } from "vitest";

import { setCounts, setNameError, setOf, setRows, setText, shortName } from "../../src/tasks/sets.js";

const sets = [
  { setId: "s1", name: "ops" },
  { setId: "s2", name: "Mail" },
];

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

test("every set is listed with how many things are in it, an empty one too, and the default set last", () => {
  expect(setRows(["s1", null, "s1"], sets).map(({ setId, name, count }) => [setId, name, count])).toEqual([
    ["s2", "Mail", 0],
    ["s1", "ops", 2],
    [null, "", 1],
  ]);
});

test("a set cannot have the name of another one or of the default one, in any letters, but its own", () => {
  const error = (name: string) => setNameError(name, "s1", sets);
  expect(error("mail")).toBe("There is a set with that name already.");
  expect(error("DEFAULT")).toBe("There is a set with that name already.");
  expect(["Ops", "letters"].map(error)).toEqual([undefined, undefined]);
  expect(error("a/b")).toBeDefined();
});
