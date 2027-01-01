import { expect, test } from "vitest";

import type { Offered, Origin } from "../../../src/task/grant-tool/offered.js";
import { countedSets, pickerSets, shownGroups } from "../../../src/task/grant-tool/sets.js";

const item = (target: string, origin: Origin): Offered => ({
  ...{
    id: target,
    link: { spelling: target, target: { kind: "builtin" } },
    target,
    origin,
    title: target,
    name: target,
    line: "",
    writes: false,
  },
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
