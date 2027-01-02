import { expect, test } from "vitest";

import type { ToolList } from "@quasit/api/internal";

import { offeredTo } from "../../../src/task/grant-tool/offered.js";
import { namedTools, silentConnections } from "../../../src/task/grant-tool/tools.js";
import { savedTask } from "../../support/saved-draft.js";

const taskOf = (taskId: string, name: string, ...called: string[]) =>
  savedTask({
    ...{ taskId, name, setId: name.includes("/") ? "s1" : null },
    tools: called.map(id => ({ alias: "a", target: { kind: "task", id } })),
  });

const members = [
  taskOf("a", "ops/a", "b"),
  { ...taskOf("b", "ops/b"), driver: "inference" as const },
  taskOf("top", "top", "caller"),
  taskOf("caller", "ops/caller", "a"),
];
const input = { required: ["namespace", "key"] };
const list = {
  builtins: [
    { id: "get", name: "kv/get", readOnly: true, input },
    { id: "claim", name: "lease/claim", input: { required: ["entries"] } },
  ],
  connections: [
    {
      connectionId: "c1",
      state: "listed",
      tools: [
        { name: "find", readOnly: true, input: {} },
        { name: "set.one", input },
      ],
    },
    { connectionId: "c2", state: "failed", tools: [] },
  ],
} as unknown as ToolList;
const connections = [
  { connectionId: "c1", name: "crm" },
  { connectionId: "c2", name: "zendesk" },
] as never;
const builtins = list.builtins.map(({ id, name }) => ({ id, name }));
const linked = { tasks: new Map(members.map(task => [task.taskId, task])), connections, builtins };

const offered = offeredTo("a", linked, namedTools(list, linked));

test("every other task is offered, then every tool", () => {
  expect(offered.map(({ target, title, line, writes }) => [target, title, line, writes])).toEqual([
    ["ops/b", "b", "Prompt task", false],
    ["top", "top", "TypeScript task", false],
    ["ops/caller", "caller", "TypeScript task", false],
    ["kv/get", "kv/get", "Reads, built in", false],
    ["lease/claim", "lease/claim", "Writes, built in", true],
    ["crm/find", "find", "Reads", false],
    ["crm/set.one", "set.one", "Writes", true],
  ]);
  expect(offered.map(({ set }) => set.name)).toEqual(["ops", "Default", "ops", "Built in", "Built in", "crm", "crm"]);
  expect(silentConnections(list, linked)).toEqual([connections[1]]);
});

test("a task that reaches this one is off, at any distance", () => {
  expect(offered.flatMap(({ target, off }) => (off ? [[target, off]] : []))).toEqual([
    ["top", "Would call itself"],
    ["ops/caller", "Would call itself"],
  ]);
});

test("a tool of the server's own that requires a namespace needs one pinned, and no other tool does", () => {
  expect(offered.flatMap(({ target, namespaced }) => (namespaced ? [target] : []))).toEqual(["kv/get"]);
});
