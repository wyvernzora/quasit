import { expect, it } from "vitest";

import type { Digest, ObjectId, VersionId } from "../../../src/saved/identity/ids.js";
import type { LinkedSet, LinkedTask, Named } from "../../../src/saved/link/members.js";
import { projectSet } from "../../../src/saved/link/project.js";
import type { LinkedBinding, Target } from "../../../src/saved/link/target.js";

const named = (id: string, name: string): Named => ({ id: id as ObjectId, name });
const digest = "0".repeat(64) as Digest;

const task = (id: string, tools: readonly LinkedBinding[] = []): LinkedTask => ({
  ...{ id: id as ObjectId, version: `${id}-v1` as VersionId },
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

it("a link to a target that is gone is broken, beside one that is whole", () => {
  const tools = [calling("fetch", toTask("b")), calling("read", toBuiltin("get"))];
  const set = setOf([task("a", tools), task("c")], { builtins: [named("get", "kv/get")] });
  const projection = projectionOf(set, "a");
  expect(projection).toMatchObject({ state: "broken", broken: [{ alias: "fetch", target: toTask("b") }] });
  expect(projection).not.toHaveProperty("tools");
  expect(projection).not.toHaveProperty("execution");
});

it("a target is looked up among the members of its own kind", () => {
  const read = calling("read", toBuiltin("b"));
  const set = setOf([task("a", [read]), task("b")]);
  expect(projectionOf(set, "a")).toMatchObject({ state: "broken", broken: [read] });
});

it("the engine calls a task and a connection by their IDs, and a tool of the server by its name", () => {
  const tools = [
    calling("fetch", toTask("b")),
    calling("list", toolOf("c1", "issues/list")),
    calling("read", toBuiltin("get")),
  ];
  const set = setOf([task("a", tools), task("b")], {
    builtins: [named("get", "kv/get")],
    connections: [{ id: "c1" as ObjectId }],
  });
  expect(projectionOf(set, "a")).toMatchObject({
    state: "whole",
    tools: [
      { binding: { alias: "fetch", target: "b" }, target: toTask("b") },
      { binding: { alias: "list", target: "c1/issues/list" }, target: toolOf("c1", "issues/list") },
      { binding: { alias: "read", target: "kv/get" }, target: toBuiltin("get") },
    ],
  });
});
