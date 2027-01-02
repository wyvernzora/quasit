import { expect, test } from "vitest";

import type { EditedTool } from "../../../src/draft/task-values.js";
import { interfaceOf, type Known, nodeOf } from "../../../src/task/may-call/grants.js";
import { savedTask } from "../../support/saved-draft.js";

type Target = EditedTool["target"];
const tool = (alias: string, target: Target): EditedTool => ({ alias, target });

const tasks = new Map([["t1", savedTask({ name: "a/find", driver: "inference" })]]);
const connections = ["crm", "mail"].map(name => ({ connectionId: name + "-id", name })) as never;
const linked = { tasks, connections, builtins: [{ id: "b1", name: "kv/get" }] };
const known: Known = { linked, tools: undefined, unbuilt: ["mail-id"] };
const granted = [
  tool("find", { kind: "task", id: "t1" }),
  tool("get", { kind: "builtin", id: "b1" }),
  tool("look", { kind: "connection", id: "crm-id", tool: "find" }),
  tool("send", { kind: "connection", id: "mail-id", tool: "send" }),
  tool("gone", { kind: "task", id: "t9" }),
  tool("odd", { kind: "builtin", id: "b9" }),
];

test("a grant says what it leads to, and whether it writes once the tools were read", () => {
  const lines = (given: Known) =>
    granted.map(each => {
      const { title, sub } = nodeOf(each, given);
      return [title, sub];
    });
  const same = [
    ["task t9", "Does not exist"],
    ["tool b9", "Built in"],
  ];
  expect(lines(known)).toEqual([
    ...[
      ["a/find", "Prompt task"],
      ["kv/get", "Built in"],
      ["crm/find", "crm"],
    ],
    ...[["mail/send", "mail, broken"], ...same],
  ]);
  const read = { builtins: [{ id: "b1", readOnly: true }], connections: [] as object[] };
  read.connections.push({ connectionId: "crm-id", tools: [{ name: "find", readOnly: false }] });
  expect(lines({ ...known, tools: read as never }).slice(1, 3)).toEqual([
    ["kv/get", "Reads, built in"],
    ["crm/find", "Writes, crm"],
  ]);
});

test("what a target takes and gives is known of a task, and of a tool once the tools were read", () => {
  const input = { title: "In" };
  const output = { title: "Out" };
  const texts = { inputSchemaText: JSON.stringify(input), outputSchemaText: JSON.stringify(output) };
  const typed = { ...linked, tasks: new Map([["t1", { ...savedTask({ name: "a/find" }), ...texts }]]) };
  const read = { builtins: [], connections: [{ connectionId: "crm-id", tools: [{ name: "find", input, output }] }] };
  const known = granted.map(each => interfaceOf(each, typed, read as never));
  expect(known.map(each => each && { input: each.input, output: each.output })).toEqual([
    { input, output },
    undefined,
    { input, output },
    undefined,
    undefined,
    undefined,
  ]);
  expect(interfaceOf(tool("look", { kind: "connection", id: "crm-id", tool: "find" }), typed, undefined)).toBe(
    undefined,
  );
});
