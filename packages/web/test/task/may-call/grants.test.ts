import { expect, test } from "vitest";

import type { EditedTool } from "../../../src/draft/task-values.js";
import { type Known, nodeOf } from "../../../src/task/may-call/grants.js";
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
