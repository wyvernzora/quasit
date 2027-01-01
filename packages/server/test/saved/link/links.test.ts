import { expect, it } from "vitest";

import type { Digest, ObjectId, VersionId } from "../../../src/saved/identity/ids.js";
import type { LinkedSet, Named, ProposedSet, ProposedTask } from "../../../src/saved/link/members.js";
import { projectSet } from "../../../src/saved/link/project.js";
import { linkSet } from "../../../src/saved/link/resolve.js";
import type { Link, ProposedBinding } from "../../../src/saved/link/target.js";

const named = (id: string, name: string): Named => ({ id: id as ObjectId, name });

function task(id: string, name: string, tools: readonly ProposedBinding[] = []): ProposedTask {
  const parts = [new TextEncoder().encode("description: Made up")];
  return { ...named(id, name), version: `${id}-v1` as VersionId, parts, product: "0".repeat(64) as Digest, tools };
}

const proposed = (tasks: readonly ProposedTask[], others: Partial<ProposedSet> = {}): ProposedSet => ({
  tasks,
  builtins: [],
  connections: [],
  ...others,
});

const selecting = (alias: string, name: string): ProposedBinding => ({ alias, link: { select: name } });

function projectionOf(set: LinkedSet, id: string) {
  const found = projectSet(set).find(projection => projection.id === id);
  if (!found) {
    throw new Error("Not projected: " + id);
  }
  return found;
}

function executionOf(set: LinkedSet, id: string) {
  const projection = projectionOf(set, id);
  if (projection.state === "broken") {
    throw new Error("Broken: " + id);
  }
  return projection.execution;
}

/** The set with some members changed, and every link that its tasks have retained. */
const changed = (set: LinkedSet, changes: Partial<ProposedSet>) => linkSet({ ...set, ...changes });

/** The same task with every reference selected again by the name it spells. */
const reselected = (from: ProposedTask): ProposedTask => ({
  ...from,
  tools: from.tools.map(tool => ({ ...tool, link: { select: (tool.link as Link).spelling } })),
});

function only(set: LinkedSet) {
  const [first, ...rest] = set.tasks;
  if (!first || rest.length > 0) {
    throw new Error("Expected one task");
  }
  return first;
}

it("a removed target stays broken when another task takes its name, until it is selected", () => {
  const before = linkSet(proposed([task("a", "main", [selecting("fetch", "media/fetch")]), task("b", "media/fetch")]));
  const unchanged = before.tasks.filter(({ id }) => id === "a");
  const newcomer = task("c", "media/fetch");
  const after = changed(before, { tasks: [...unchanged, newcomer] });

  const link = { spelling: "media/fetch", target: { kind: "task", id: "b" } };
  const projection = projectionOf(after, "a");
  expect(projection).toMatchObject({ state: "broken", broken: [{ alias: "fetch", link }] });
  expect(projection).not.toHaveProperty("tools");
  expect(projection).not.toHaveProperty("execution");

  const repaired = changed(before, { tasks: [...unchanged.map(reselected), newcomer] });
  expect(projectionOf(repaired, "a")).toMatchObject({
    state: "whole",
    tools: [{ binding: { alias: "fetch", target: "media/fetch" }, target: { kind: "task", id: "c" } }],
  });
});

it("a target that was missing when it was saved stays unresolved once its name exists, until it is selected", () => {
  const before = linkSet(proposed([task("a", "main", [selecting("fetch", "media/fetch")])]));
  const broken = [{ alias: "fetch", link: { spelling: "media/fetch", target: { kind: "unresolved" } } }];
  expect(projectionOf(before, "a")).toMatchObject({ state: "broken", broken });

  const created = task("b", "media/fetch");
  const after = changed(before, { tasks: [...before.tasks, created] });
  expect(projectionOf(after, "a")).toMatchObject({ state: "broken", broken });

  const repaired = changed(before, { tasks: [reselected(only(before)), created] });
  expect(projectionOf(repaired, "a")).toMatchObject({ state: "whole", tools: [{ target: { kind: "task", id: "b" } }] });
  expect(only(before).authored).not.toBe(projectionOf(repaired, "a").authored);
});

it.each<[string, ProposedSet, string]>([
  ["task names", proposed([task("a", "one"), task("b", "one")]), "Duplicate tool name: one"],
  [
    "names of a task and a connection's tool",
    proposed([task("a", "tickets/list")], { connections: [named("t", "tickets")] }),
    "Tools of others are named inside the connection: tickets",
  ],
])("a set is refused for the same %s", (_, set, message) => {
  expect(() => linkSet(set)).toThrow(message);
  const linked = { ...set, tasks: set.tasks.map(entry => ({ ...entry, tools: [], authored: entry.product })) };
  expect(() => projectSet(linked)).toThrow(message);
});

it("a task with one broken link beside a whole one is broken", () => {
  const tools = [selecting("read", "kv/get"), selecting("fetch", "media/fetch")];
  const set = linkSet(proposed([task("a", "main", tools)], { builtins: [named("get", "kv/get")] }));
  const projection = projectionOf(set, "a");
  expect(projection).toMatchObject({ state: "broken", broken: [{ alias: "fetch" }] });
  expect(projection).not.toHaveProperty("tools");
  expect(projection).not.toHaveProperty("execution");
});

it("a tool whose name would read as a pattern of names is led to by no link", () => {
  const tools = [selecting("any", "mail/*"), selecting("inner", "mail/a/*"), selecting("one", "mail/a*")];
  const set = linkSet(proposed([task("a", "main", tools)], { connections: [named("m", "mail")] }));
  const target = { kind: "unresolved" };
  expect(projectionOf(set, "a")).toMatchObject({
    state: "broken",
    broken: [
      { alias: "any", link: { spelling: "mail/*", target } },
      { alias: "inner", link: { spelling: "mail/a/*", target } },
    ],
  });
});

it("a target is looked up among the members of its own kind", () => {
  const link = { spelling: "kv/get", target: { kind: "builtin", id: "b" as ObjectId } } as const;
  const set = linkSet(proposed([task("a", "main", [{ alias: "read", link }]), task("b", "media/fetch")]));
  expect(projectionOf(set, "a")).toMatchObject({ state: "broken", broken: [{ alias: "read", link }] });
});

it("a renamed target changes what its caller executes and not what was authored", () => {
  const before = linkSet(proposed([task("a", "main", [selecting("fetch", "media/fetch")]), task("b", "media/fetch")]));
  const copy = structuredClone(before);
  const renamed = before.tasks.map(entry => (entry.id === "b" ? { ...entry, name: "media/get" } : entry));
  const after = changed(before, { tasks: renamed });

  const old = projectionOf(before, "a");
  const current = projectionOf(after, "a");
  expect(old).toMatchObject({ tools: [{ binding: { target: "media/fetch" }, target: { id: "b" } }] });
  expect(current).toMatchObject({ tools: [{ binding: { target: "media/get" }, target: { id: "b" } }] });
  expect(current.authored).toBe(old.authored);
  expect(executionOf(after, "a")).not.toBe(executionOf(before, "a"));
  expect(before).toEqual(copy);
});

it("a connection's tool and a built-in tool are followed by identity, not by name", () => {
  const tools = [selecting("list", "tickets/issues/list"), selecting("read", "kv/get")];
  const builtins = [named("get", "kv/get")];
  const before = linkSet(proposed([task("a", "main", tools)], { builtins, connections: [named("c1", "tickets")] }));

  const renamed = changed(before, { connections: [named("c1", "desk")] });
  expect(projectionOf(renamed, "a")).toMatchObject({
    tools: [
      { binding: { target: "desk/issues/list" }, target: { kind: "connection", id: "c1", tool: "issues/list" } },
      { binding: { target: "kv/get" }, target: { kind: "builtin", id: "get" } },
    ],
  });

  const replaced = changed(before, { builtins: [named("other", "kv/get")], connections: [named("c2", "tickets")] });
  expect(projectionOf(replaced, "a")).toMatchObject({
    state: "broken",
    broken: [
      { alias: "list", link: { target: { kind: "connection", id: "c1", tool: "issues/list" } } },
      { alias: "read", link: { target: { kind: "builtin", id: "get" } } },
    ],
  });
});

/** A linked set with one more task, whose binding `call` retains a link to `tool` of the connection `c`. */
function calling(tool: unknown, others: Partial<ProposedSet>): LinkedSet {
  const { tasks = [], ...rest } = others;
  const link = { spelling: "desk/c", target: { kind: "connection", id: "c", tool } } as unknown as Link;
  const linked = linkSet(proposed([...tasks, task("a", "main")]));
  const callers = linked.tasks.map(entry =>
    entry.id === "a" ? { ...entry, tools: [{ alias: "call", link }] } : entry,
  );
  return { ...linked, ...rest, tasks: callers };
}

it.each<[string, LinkedSet, string]>([
  [
    "of a connection renamed into a task's name",
    calling("c", { tasks: [task("b", "a/b/c")], connections: [named("c", "a/b")] }),
    "a/b/c",
  ],
  [
    "without a tool's name that a built-in tool has",
    calling("", { builtins: [named("b", "desk/")], connections: [named("c", "desk")] }),
    "desk/",
  ],
])("a name %s refuses the set, as it does not lead to its target", (_, set, name) => {
  expect(() => projectSet(set)).toThrow(`The name "${name}" does not lead to the target of call of main`);
});
