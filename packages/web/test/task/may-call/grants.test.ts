import { expect, test } from "vitest";

import type { ListedTaskToolsItem, Tool } from "@quasit/api";

import type { Calls } from "../../../src/task/may-call/calls.js";
import { grantsOf, neverCalledText } from "../../../src/task/may-call/grants.js";
import { taskAt } from "../../support/fake-tasks.js";

const tool = (name: string, kind: Tool["kind"], readOnly?: true): Tool => ({
  ...{ name, kind, driver: "mcp", description: "", input: {}, output: {} },
  ...(readOnly && { readOnly }),
});

const known = {
  tasks: [{ ...taskAt("tasks/support/classify"), driver: "inference" }, taskAt("tasks/support/lookup")],
  contracts: {
    tools: [tool("kv/get", "host", true), tool("zendesk/update", "connection")],
    unreachable: ["crm"],
    unusable: [],
  },
  problems: [],
};

const never = (...aliases: string[]): Calls => ({ lines: new Map(), never: new Set(aliases) });

const grants = (tools: ListedTaskToolsItem[], calls: Calls = never(), looked: Parameters<typeof grantsOf>[1] = known) =>
  grantsOf({ ...taskAt("tasks/a"), tools }, looked, calls);

const lines = (...args: Parameters<typeof grants>) => grants(...args).map(({ line }) => line);

test("a grant's line says what its target is, one for each grant of the same target", () => {
  const tools = [
    { alias: "classify", target: "support/classify" },
    { alias: "lookup", target: "support/lookup" },
    { alias: "get", target: "kv/get" },
    { alias: "update", target: "zendesk/update" },
    { alias: "find", target: "crm/find" },
    { alias: "gone", target: "gone" },
  ];
  expect(lines(tools)).toEqual([
    ...["Prompt task", "Task", "Reads, built in", "Writes, zendesk", "Writes, crm, broken", "Does not exist"],
  ]);
  const twice = grants([
    { alias: "get", target: "kv/get" },
    { alias: "other", target: "kv/get" },
  ]);
  expect(twice.map(({ alias, line }) => [alias, line])).toEqual([
    ["get", "Reads, built in"],
    ["other", "Reads, built in, as other"],
  ]);
});

test("a grant is named by its target, with its alias where another grant has the same name", () => {
  const find = [
    { alias: "find", target: "a/find" },
    { alias: "find-2", target: "b/find" },
    { alias: "get", target: "kv/get" },
    { alias: "other", target: "kv/get" },
    { alias: "save", target: "kv/set" },
  ];
  const tasks = [taskAt("tasks/a/find"), taskAt("tasks/b/find")];
  expect(grants(find, never(), { ...known, tasks }).map(({ name }) => name)).toEqual([
    ...["find as find", "find as find-2", "kv/get as get", "kv/get as other", "kv/set"],
  ]);
});

test("after it stand the alias, when that is not the target's last segment, and the properties it pins", () => {
  const pinned = { alias: "note", target: "zendesk/update", pinned: ["channel", "tone"] };
  expect(lines([pinned])).toEqual(["Writes, zendesk, as note, Pinned: channel, tone"]);
  expect(lines([pinned], never("note"))).toEqual(["Granted, never called, as note, Pinned: channel, tone"]);
  expect(lines([{ alias: "update", target: "zendesk/update", pinned: [] }])).toEqual(["Writes, zendesk"]);
});

test("a grant the code never calls says so in place of its kind, unless its target does not exist", () => {
  const tools = [
    { alias: "get", target: "kv/get" },
    { alias: "gone", target: "zendesk/gone" },
    { alias: "find", target: "crm/find" },
  ];
  const found = grants(tools, never("get", "gone"));
  expect(found.map(({ line, uncalled }) => [line, uncalled])).toEqual([
    ["Granted, never called", true],
    ["Does not exist", false],
    ["Writes, crm, broken", false],
  ]);
  expect(lines(tools, "reading")[0]).toBe("Reads, built in");
});

test("until the contracts are read a tool has no line, called or not", () => {
  const tools = [
    { alias: "get", target: "kv/get" },
    { alias: "lookup", target: "support/lookup" },
  ];
  expect(lines(tools, never("get", "lookup"), { ...known, contracts: undefined })).toEqual([
    "",
    "Granted, never called",
  ]);
});

test("the heading counts the grants that are never called, and says nothing when it has none", () => {
  expect(neverCalledText([{ uncalled: true }, { uncalled: false }, { uncalled: true }])).toBe("2 never called");
  expect(neverCalledText([{ uncalled: false }])).toBeUndefined();
});
