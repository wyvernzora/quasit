import { expect, it } from "vitest";

import type { Digest, ObjectId, VersionId } from "../../../src/saved/identity/ids.js";
import type { LinkedSet, LinkedTask, Named } from "../../../src/saved/link/members.js";
import { projectSet } from "../../../src/saved/link/project.js";
import type { LinkedBinding, Target } from "../../../src/saved/link/target.js";

const named = (id: string, name: string): Named => ({ id: id as ObjectId, name });
const digest = "0".repeat(64) as Digest;

const task = (id: string, name: string, tools: readonly LinkedBinding[] = []): LinkedTask => ({
  ...{ ...named(id, name), version: `${id}-v1` as VersionId },
  ...{ product: digest, authored: digest, tools },
});

const calling = (alias: string, target: Target): LinkedBinding => ({ alias, target });
const toTask = (id: string) => ({ kind: "task", id: id as ObjectId }) as const;
const toBuiltin = (id: string) => ({ kind: "builtin", id: id as ObjectId }) as const;
const toolOf = (id: string, tool: string) => ({ kind: "connection", id: id as ObjectId, tool }) as const;

const setOf = (tasks: readonly LinkedTask[], others: Partial<LinkedSet> = {}): LinkedSet => ({
  tasks,
  builtins: [],
  connections: [],
  ...others,
});

function projectionOf(set: LinkedSet, id: string) {
  const found = projectSet(set).find(projection => projection.id === id);
  if (!found) {
    throw new Error("Not projected: " + id);
  }
  return found;
}

it("a removed target stays broken when another task takes its name, beside a link that is whole", () => {
  const tools = [calling("fetch", toTask("b")), calling("read", toBuiltin("get"))];
  const set = setOf([task("a", "main", tools), task("c", "media/fetch")], { builtins: [named("get", "kv/get")] });
  const projection = projectionOf(set, "a");
  expect(projection).toMatchObject({ state: "broken", broken: [{ alias: "fetch", target: toTask("b") }] });
  expect(projection).not.toHaveProperty("tools");
  expect(projection).not.toHaveProperty("execution");
});

it("a target is looked up among the members of its own kind", () => {
  const read = calling("read", toBuiltin("b"));
  const set = setOf([task("a", "main", [read]), task("b", "media/fetch")]);
  expect(projectionOf(set, "a")).toMatchObject({ state: "broken", broken: [read] });
});

it("each kind of target is followed by its identity, whatever it is called", () => {
  const tools = [
    calling("fetch", toTask("b")),
    calling("list", toolOf("c1", "issues/list")),
    calling("read", toBuiltin("get")),
  ];
  const set = setOf([task("a", "main", tools), task("b", "media/get")], {
    builtins: [named("get", "kv/get")],
    connections: [named("c1", "desk")],
  });
  expect(projectionOf(set, "a")).toMatchObject({
    state: "whole",
    tools: [
      { binding: { alias: "fetch", target: "media/get" }, target: toTask("b") },
      { binding: { alias: "list", target: "desk/issues/list" }, target: toolOf("c1", "issues/list") },
      { binding: { alias: "read", target: "kv/get" }, target: toBuiltin("get") },
    ],
  });
});

it.each<[string, LinkedSet, string]>([
  ["the same task names", setOf([task("a", "one"), task("b", "one")]), "Duplicate tool name: one"],
  [
    "a task inside a connection",
    setOf([task("a", "tickets/list")], { connections: [named("t", "tickets")] }),
    "Tools of others are named inside the connection: tickets",
  ],
  [
    "a name that leads to another target",
    setOf([task("a", "main", [calling("call", toolOf("c", "c"))]), task("b", "a/b/c")], {
      connections: [named("c", "a/b")],
    }),
    'The name "a/b/c" does not lead to the target of call of main',
  ],
])("a set is refused for %s", (_, set, message) => {
  expect(() => projectSet(set)).toThrow(message);
});
