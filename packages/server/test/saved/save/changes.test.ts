import { expect, it } from "vitest";

import { affectedTasks, draftDifference, touchedIdentities } from "../../../src/saved/save/changes.js";
import { observe } from "../../support/saved/saving.js";

type Given = Parameters<typeof observe>[0];

const changes = (before: Given, after: Given) => draftDifference(observe(before).draft, observe(after).draft);
const touched = (...given: Parameters<typeof changes>) =>
  touchedIdentities(changes(...given))
    .map(identity => identity.join(": "))
    .sort();

const a = { id: "a", name: "one" };
const b = { id: "b", name: "two" };
const inA = { id: "c", taskId: "a", name: "case" };

it("touches both tasks and both names when two tasks swap them, and no inventory", () => {
  const swapped = [
    { id: "a", name: "two", version: "a-v2" },
    { id: "b", name: "one", version: "b-v2" },
  ];
  expect(touched({ tasks: [a, b], cases: [inA] }, { tasks: swapped, cases: [inA] })).toEqual([
    "task name: one",
    "task name: two",
    "task: a",
    "task: b",
  ]);
});

it("touches the names and inventories of both owners of a moved case, and neither owner", () => {
  const before = { tasks: [a, b], cases: [inA] };
  const after = { tasks: [a, b], cases: [{ ...inA, taskId: "b", version: "c-v2" }] };
  expect(touched(before, after)).toEqual([
    "case inventory: a",
    "case inventory: b",
    "case name: a: case",
    "case name: b: case",
    "case: c",
  ]);
  expect(affectedTasks(changes(before, after))).toEqual(["a", "b"]);
});

it("touches no name where only the content changed", () => {
  const edited = { tasks: [{ ...a, version: "a-v2" }], cases: [{ ...inA, version: "c-v2" }] };
  expect(touched({ tasks: [a], cases: [inA] }, edited)).toEqual(["case inventory: a", "case: c", "task: a"]);
});
