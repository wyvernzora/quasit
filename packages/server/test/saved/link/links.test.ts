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

it("tasks saved together refer to each other in any order", () => {
  const tasks = [
    task("a", "one", [selecting("next", "two")]),
    task("b", "two", [selecting("back", "one"), selecting("last", "three")]),
    task("c", "three"),
  ];
  const forward = projectSet(linkSet(proposed(tasks)));
  const reversed = projectSet(linkSet(proposed(tasks.toReversed())));
  expect(reversed.toReversed()).toEqual(forward);
  expect(forward[1]).toMatchObject({ tools: [{ target: { id: "a" } }, { target: { id: "c" } }] });
});

it.each<[string, ProposedSet, string]>([
  ["task IDs", proposed([task("a", "one"), { ...task("a", "two"), version: "v2" as VersionId }]), "Duplicate ID: a"],
  [
    "version IDs",
    proposed([task("a", "one"), { ...task("b", "two"), version: "a-v1" as VersionId }]),
    "Duplicate version ID: a-v1",
  ],
  [
    "ID of a task and a built-in tool",
    proposed([task("x", "one")], { builtins: [named("x", "kv/get")] }),
    "Duplicate ID: x",
  ],
  [
    "ID of a task and a connection",
    proposed([task("x", "one")], { connections: [named("x", "tickets")] }),
    "Duplicate ID: x",
  ],
  [
    "ID of a built-in tool and a connection",
    proposed([], { builtins: [named("x", "kv/get")], connections: [named("x", "tickets")] }),
    "Duplicate ID: x",
  ],
  ["built-in tool IDs", proposed([], { builtins: [named("x", "kv/get"), named("x", "kv/set")] }), "Duplicate ID: x"],
  ["connection IDs", proposed([], { connections: [named("x", "tickets"), named("x", "desk")] }), "Duplicate ID: x"],
  [
    "connection names",
    proposed([], { connections: [named("c1", "tickets"), named("c2", "tickets")] }),
    "Duplicate connection name: tickets",
  ],
  [
    "names of a built-in tool and a connection's tool",
    proposed([], { builtins: [named("get", "kv/get")], connections: [named("c1", "kv")] }),
    "Tools of others are named inside the connection: kv",
  ],
  ["task names", proposed([task("a", "one"), task("b", "one")]), "Duplicate tool name: one"],
  [
    "names of a task and a built-in tool",
    proposed([task("a", "kv/get")], { builtins: [named("t", "kv/get")] }),
    "Duplicate tool name: kv/get",
  ],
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

it("a target is looked up among the members of its own kind", () => {
  const link = { spelling: "kv/get", target: { kind: "builtin", id: "b" as ObjectId } } as const;
  const set = linkSet(proposed([task("a", "main", [{ alias: "read", link }]), task("b", "media/fetch")]));
  expect(projectionOf(set, "a")).toMatchObject({ state: "broken", broken: [{ alias: "read", link }] });
});

it("a renamed task changes what it executes and not what was authored", () => {
  const before = linkSet(proposed([task("a", "main")]));
  const after = changed(before, { tasks: [{ ...only(before), name: "other" }] });
  expect(only(after).authored).toBe(only(before).authored);
  expect(executionOf(after, "a")).not.toBe(executionOf(before, "a"));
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

it("a link that is both retained and selected refuses the whole set", () => {
  const link = { spelling: "kv/get", target: { kind: "builtin", id: "old" }, select: "kv/get" } as unknown as Link;
  const linked = linkSet(proposed([task("a", "main")], { builtins: [named("new", "kv/get")] }));
  const set = { ...linked, tasks: linked.tasks.map(entry => ({ ...entry, tools: [{ alias: "read", link }] })) };
  const message = "A link is both retained and selected: read of main";
  expect(() => linkSet(set)).toThrow(message);
  expect(() => projectSet(set)).toThrow(message);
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

const numbered = { id: "c", name: 123 } as unknown as Named;

it.each<[string, LinkedSet, string]>([
  [
    "of a connection renamed into a task's name",
    calling("c", { tasks: [task("b", "a/b/c")], connections: [named("c", "a/b")] }),
    "a/b/c",
  ],
  [
    "of a connection that seems to be inside another",
    calling("c", { connections: [named("other", "a"), named("c", "a/b")] }),
    "a/b/c",
  ],
  ["of a connection without a name", calling("c", { connections: [named("c", "")] }), "/c"],
  [
    "without a tool's name that a built-in tool has",
    calling("", { builtins: [named("b", "desk/")], connections: [named("c", "desk")] }),
    "desk/",
  ],
  [
    "of a connection whose name is a number",
    calling("read", { builtins: [named("b", "123/read")], connections: [numbered] }),
    "123/read",
  ],
  ["with an empty tool's name", calling("", { connections: [named("c", "tickets")] }), "tickets/"],
  ["with a missing tool's name", calling(undefined, { connections: [named("c", "tickets")] }), "tickets/undefined"],
])("a name %s refuses the set, as it does not lead to its target", (_, set, name) => {
  expect(() => projectSet(set)).toThrow(`The name "${name}" does not lead to the target of call of main`);
});
