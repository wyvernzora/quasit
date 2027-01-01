import { expect, test } from "vitest";

import type { ToolList } from "@quasit/api/internal";

import { type EditedTool, linkToTask } from "../../../src/draft/task-values.js";
import { offeredTo } from "../../../src/task/grant-tool/offered.js";
import { namedTools, silentConnections } from "../../../src/task/grant-tool/tools.js";
import { savedTask } from "../../support/saved-draft.js";

const grantOf = (link: EditedTool["link"]) => ({ alias: "a", link });
const taskOf = (taskId: string, name: string, ...called: string[]) =>
  savedTask({
    ...{ taskId, name },
    tools: called.map(id => grantOf(linkToTask(savedTask({ taskId: id, name: "was" })))),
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
const linked = { tasks: new Map(members.map(task => [task.taskId, task])), connections };

const offered = (...granted: EditedTool["link"][]) =>
  offeredTo("a", granted.map(grantOf), linked, namedTools(list, linked));

test("every other task is offered, then every tool", () => {
  expect(offered().map(({ target, title, name, line, writes }) => [target, title, name, line, writes])).toEqual([
    ["ops/b", "b", "b", "Prompt task", false],
    ["ops/caller", "caller", "caller", "TypeScript task", false],
    ["top", "top", "top", "TypeScript task", false],
    ["kv/get", "kv/get", "kv/get", "Reads, built in", false],
    ["lease/claim", "lease/claim", "lease/claim", "Writes, built in", true],
    ["crm/find", "find", "crm/find", "Reads", false],
    ["crm/set.one", "set.one", "crm/set.one", "Writes", true],
  ]);
  expect(offered().map(({ origin }) => origin)).toEqual([
    ...[{ set: "ops" }, { set: "ops" }, { set: "" }, { builtIn: true }, { builtIn: true }],
    ...[{ connection: "crm" }, { connection: "crm" }],
  ]);
  expect(silentConnections(list, linked)).toEqual(["zendesk"]);
});

test("a target that is granted is off by its ID, and so is a task that reaches this one, at any distance", () => {
  const off = (...granted: EditedTool["link"][]) =>
    offered(...granted).flatMap(each => (each.off ? [[each.target, each.off]] : []));
  expect(off()).toEqual([
    ["ops/caller", "Would call itself"],
    ["top", "Would call itself"],
  ]);
  const find = { kind: "connection", id: "c1", tool: "find" } as const;
  const renamed = { spelling: "old/b", target: { kind: "task", id: "b" } } as const;
  expect(off(renamed, { spelling: "mail/find", target: find })).toEqual([
    ["ops/b", "Already granted"],
    ["ops/caller", "Would call itself"],
    ["top", "Would call itself"],
    ["crm/find", "Already granted"],
  ]);
  // A grant of a task that is gone is none of the task that has its name now.
  expect(off({ spelling: "ops/b", target: { kind: "task", id: "gone" } })).toEqual(off());
});

test("a tool of the server's own that requires a namespace needs one pinned, and no other tool does", () => {
  expect(offered().flatMap(({ target, namespaced }) => (namespaced ? [target] : []))).toEqual(["kv/get"]);
});
