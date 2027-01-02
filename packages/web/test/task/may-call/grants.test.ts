import { expect, test } from "vitest";

import type { EditedTool } from "../../../src/draft/task-values.js";
import { grantsOf, type Known } from "../../../src/task/may-call/grants.js";
import { entryOf } from "../../../src/tasks/saved.js";
import { savedTask } from "../../support/saved-draft.js";

type Target = EditedTool["link"]["target"];
const tool = (alias: string, spelling: string, target: Target, pinned?: object): EditedTool => ({
  ...{ alias, link: { spelling, target }, ...(pinned && { with: { ...pinned } }) },
});

const tasks = new Map([["t1", savedTask({ name: "a/find", driver: "inference" })]]);
const connections = ["crm", "mail"].map(name => ({ connectionId: name + "-id", name })) as never;
const linked = { tasks, connections };
const known: Known = {
  ...{ linked, entries: [entryOf(savedTask({ name: "a/find", driver: "inference" }), linked)] },
  ...{ tools: undefined, unbuilt: ["mail-id"] },
};
const granted = [
  tool("find", "old/find", { kind: "task", id: "t1" }),
  tool("get", "kv/get", { kind: "builtin", id: "b1" }, { namespace: "a" }),
  tool("look", "crm/find", { kind: "connection", id: "crm-id", tool: "find" }),
  tool("send", "mail/send", { kind: "connection", id: "mail-id", tool: "send" }),
  tool("gone", "ops/gone", { kind: "task", id: "t9" }),
  tool("odd", "ops/odd", { kind: "unresolved" }),
];

test("a grant says what it leads to, and whether it writes once the tools were read", () => {
  const lines = (given: Known) => grantsOf(granted, given).map(({ node, line }) => [node.title, line]);
  const same = [
    ["ops/gone", "Does not exist"],
    ["ops/odd", "Does not exist"],
  ];
  expect(lines(known)).toEqual([
    ...[
      ["a/find", "Prompt task"],
      ["kv/get", "Built in, Pinned: namespace"],
      ["crm/find", "crm, as look"],
    ],
    ...[["mail/send", "mail, broken"], ...same],
  ]);
  const read = { builtins: [{ id: "b1", readOnly: true }], connections: [] as object[] };
  read.connections.push({ connectionId: "crm-id", tools: [{ name: "find", readOnly: false }] });
  expect(lines({ ...known, tools: read as never }).slice(1, 3)).toEqual([
    ["kv/get", "Reads, built in, Pinned: namespace"],
    ["crm/find", "Writes, crm, as look"],
  ]);
});

test("a grant is named by its target, with its alias where another grant has the same name", () => {
  const twice = [tool("one", "kv/get", { kind: "builtin", id: "b1" }), ...granted.slice(0, 2)];
  expect(grantsOf(twice, known).map(({ name }) => name)).toEqual(["kv/get as one", "a/find", "kv/get as get"]);
});
