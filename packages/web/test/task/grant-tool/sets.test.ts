import { expect, test } from "vitest";

import type { Offered, Origin } from "../../../src/task/grant-tool/offered.js";
import { countedSets, emptyText, pickerSets, shownGroups } from "../../../src/task/grant-tool/sets.js";

const item = (target: string, origin: Origin): Offered => ({
  ...{ target, origin, title: target, name: target, line: "", writes: false },
});

const offered = [
  item("kv/get", { builtIn: true }),
  item("zendesk/update", { connection: "zendesk" }),
  item("crm/Find", { connection: "crm" }),
  item("top", { set: "" }),
  item("support/rules/match", { set: "support/rules" }),
  item("support/route", { set: "support" }),
  item("support-old/x", { set: "support-old" }),
  item("unsorted/y", { set: "unsorted" }),
];
const sets = pickerSets(offered, ["mail"]);

const counts = (query: string) => {
  const { all, counts } = countedSets(offered, sets, query);
  return [all, ...counts.map(({ count }) => count)];
};
const shown = (query: string, name?: string, nth = 0) => {
  const set = sets.filter(each => each.name === name)[nth]?.key;
  return shownGroups(offered, sets, { set, query }).map(({ set, items }) => [
    set.name,
    ...items.map(({ target }) => target),
  ]);
};

test("the sets are the tasks' as a tree, then the tasks in none, the connections, and the server's own tools", () => {
  expect(sets.map(({ name, leaf, depth }) => [name, leaf, depth])).toEqual([
    ["support", "support", 0],
    ["support/rules", "rules", 1],
    ["support-old", "support-old", 0],
    ["unsorted", "unsorted", 0],
    ["unsorted", "unsorted", 0],
    ["crm/", "crm/", 0],
    ["mail/", "mail/", 0],
    ["zendesk/", "zendesk/", 0],
    ["Built in", "Built in", 0],
  ]);
  expect(sets.filter(({ silent }) => silent).map(({ name }) => name)).toEqual(["mail/"]);
  expect(new Set(sets.map(({ key }) => key)).size).toBe(sets.length);
  const nested = pickerSets([item("ops/alerts/page", { set: "ops/alerts" })], []);
  expect(nested.map(({ name }) => name)).toEqual(["ops", "ops/alerts"]);
  expect(pickerSets([], [])).toEqual([]);
});

test("a set counts its own and its sub-sets', of which the filter leaves some", () => {
  expect(counts("")).toEqual([8, 2, 1, 1, 1, 1, 1, 0, 1, 1]);
  expect(counts("support/r")).toEqual([2, 2, 1, 0, 0, 0, 0, 0, 0, 0]);
});

test("the filter matches a target's full name or its set's, whatever the case and the space around it", () => {
  expect(shown(" FIND ")).toEqual([["crm/", "crm/Find"]]);
  expect(shown("built")).toEqual([["Built in", "kv/get"]]);
  expect(shown("unsorted")).toEqual([
    ["unsorted", "unsorted/y"],
    ["unsorted", "top"],
  ]);
  expect(shown("nothing")).toEqual([]);
});

test("a set shows its own and its sub-sets' under a heading each, and everything shows every set that holds any", () => {
  expect(shown("", "support")).toEqual([
    ["support", "support/route"],
    ["support/rules", "support/rules/match"],
  ]);
  expect(shown("", "support/rules")).toEqual([["support/rules", "support/rules/match"]]);
  expect(shown("", "unsorted", 1)).toEqual([["unsorted", "top"]]);
  expect(shown("").map(([name]) => name)).toEqual(sets.map(({ name }) => name));
  expect(shown("match", "zendesk/")).toEqual([]);
});

test("a connection that did not answer shows though it holds nothing, unless the filter leaves it out", () => {
  expect(shown("", "mail/")).toEqual([["mail/"]]);
  expect(shown("mail")).toEqual([["mail/"]]);
  expect(shown("mai", "crm/")).toEqual([]);
  expect(shown("crm")).toEqual([["crm/", "crm/Find"]]);
});

test("a set that is gone shows everything", () => {
  expect(shownGroups(offered, sets, { set: "connection:gone", query: "find" })).toHaveLength(1);
});

test("nothing shown is told as nothing that matches, or nothing left without a filter", () => {
  expect(emptyText(" pager ")).toBe("Nothing matches “pager”.");
  expect(emptyText(" ")).toBe("Nothing left to grant.");
});
