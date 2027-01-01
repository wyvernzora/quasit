import { expect, test } from "vitest";

import type { ListedTaskToolsItem, Tool } from "@quasit/api";

import type { Calls } from "../../../src/task/may-call/calls.js";
import { grantsOf } from "../../../src/task/may-call/grants.js";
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
