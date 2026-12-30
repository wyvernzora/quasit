import { expect, test } from "vitest";

import type { Tool } from "@quasit/api";

import { offeredTo } from "../../../src/task/grant-tool/offered.js";
import type { TaskEntry } from "../../../src/tasks/entries.js";
import { taskAt } from "../../support/fake-tasks.js";

const tool = (name: string, kind: Tool["kind"], more: Partial<Tool> = {}): Tool => ({
  ...{ name, kind, driver: "mcp", description: "", input: {}, output: {} },
  ...more,
});

const calls = (path: string, ...targets: string[]) => ({
  ...taskAt("tasks/" + path),
  tools: targets.map(target => ({ alias: "a", target })),
});

const tasks: TaskEntry[] = [
  calls("ops/a", "ops/b"),
  { ...calls("ops/b"), driver: "inference" },
  calls("top", "ops/caller"),
  calls("ops/caller", "ops/a"),
  { name: "ops/broken", description: "Broken", path: "tasks/ops/broken", tools: [] },
];

const input = { required: ["namespace", "key"] };
const contracts = {
  tools: [
    tool("ops/a", "task"),
    tool("ops/b", "task"),
    tool("kv/get", "host", { readOnly: true, input }),
    tool("lease/claim", "host", { input: { required: ["entries"] } }),
    tool("crm/find", "connection", { readOnly: true }),
    tool("crm/set.one", "connection", { input }),
  ],
  unreachable: ["zendesk"],
  unusable: ["crm/odd"],
};

const offered = (granted: string[] = [], read: typeof contracts | undefined = contracts) =>
  offeredTo("ops/a", tasks, read, new Set(granted));
const named = (target: string, granted?: string[]) => offered(granted).find(each => each.target === target);

test("every other task that loads is offered, then every tool", () => {
  expect(offered().map(({ target, title, name, line, writes }) => [target, title, name, line, writes])).toEqual([
    ["ops/b", "b", "b", "Prompt task", false],
    ["top", "top", "top", "TypeScript task", false],
    ["ops/caller", "caller", "caller", "TypeScript task", false],
    ["kv/get", "kv/get", "kv/get", "Reads, built in", false],
    ["lease/claim", "lease/claim", "lease/claim", "Writes, built in", true],
    ["crm/find", "find", "crm/find", "Reads", false],
    ["crm/set.one", "set.one", "crm/set.one", "Writes", true],
  ]);
  expect(offered().map(({ origin }) => origin)).toEqual([
    ...[{ set: "ops" }, { set: "" }, { set: "ops" }, { builtIn: true }, { builtIn: true }],
    ...[{ connection: "crm" }, { connection: "crm" }],
  ]);
});

test("until the contracts are read the tasks alone are offered", () => {
  const unread = offeredTo("ops/a", tasks, undefined, new Set());
  expect(unread.map(({ target }) => target)).toEqual(["ops/b", "top", "ops/caller"]);
});

test("a target that is granted is off, and so is a task that reaches this one, at any distance", () => {
  const off = (granted: string[]) => offered(granted).flatMap(({ target, off }) => (off ? [[target, off]] : []));
  expect(off([])).toEqual([
    ["top", "Would call itself"],
    ["ops/caller", "Would call itself"],
  ]);
  expect(off(["ops/b", "ops/caller", "crm/find"])).toEqual([
    ["ops/b", "Already granted"],
    ["top", "Would call itself"],
    ["ops/caller", "Already granted"],
    ["crm/find", "Already granted"],
  ]);
});

test("a tool of the server's own that requires a namespace needs one pinned, and no other tool does", () => {
  expect(named("kv/get")?.namespaced).toBe(true);
  expect(named("lease/claim")?.namespaced).toBeUndefined();
  expect(named("crm/set.one")?.namespaced).toBeUndefined();
});
