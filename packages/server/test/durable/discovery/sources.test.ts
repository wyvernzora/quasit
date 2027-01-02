import { expect, it } from "vitest";

import { ToolError } from "@quasit/core";

import { currentTerms, storedTool } from "../../../dist/durable/admission/terms.js";
import { recordedTools } from "../../../dist/durable/discovery/sources.js";
import type { Listed, Listing, Terms } from "../../../dist/durable/frames/kinds.js";
import { graphOf, taskOf, toolOf } from "../../support/durable/graph.ts";

const identity = "0123456789abcdef".repeat(4);
const root = taskOf("root", ["kv/get", "a/one", { alias: "again", target: "a/one" }, "b/one"]);
const graph = graphOf(root);
const decided = (alias: string, target: string, allowed = true) => {
  return { callerRevision: root.revision, alias, target, allowed };
};
const terms: Terms = {
  state: "server",
  hosts: [storedTool(toolOf("kv/get"))],
  grants: [decided("kv_get", "kv/get")],
  sources: [
    { name: "a", identity },
    { name: "b", identity: null },
  ],
};
const one: Listed = {
  name: "a",
  status: "listed",
  tools: [storedTool(toolOf("a/one", { driver: "http", schemaTier: "foreign", readOnly: true }))],
  grants: [decided("a_one", "a/one"), decided("again", "a/one", false)],
};
const lost: Listing = { name: "b", status: "unavailable" };

it("gives a run its tools and its sources as they were recorded, none of which can run", async () => {
  const { tools, sources, policy } = recordedTools(graph, terms, [one, lost]);
  expect(tools.map(storedTool)).toEqual(terms.hosts);
  expect(sources.map(({ name }) => name)).toEqual(["a", "b"]);
  const { signal } = new AbortController();
  const listed = (await sources[0]?.list(signal)) ?? [];
  expect(listed.map(storedTool)).toEqual(one.tools);
  await expect(sources[1]?.list(signal)).rejects.toThrow("The source was unavailable");
  for (const tool of [...tools, ...listed]) {
    const refusal = new ToolError("Tool unavailable or no longer permitted");
    await expect(tool.execute({}, signal)).rejects.toStrictEqual(refusal);
  }
  const asked = (alias: string, name: string) =>
    policy(root, { alias, target: name }, { kind: "host", contract: toolOf(name).contract });
  expect([asked("kv_get", "kv/get"), asked("a_one", "a/one"), asked("again", "a/one")]).toEqual([true, true, false]);
  // Only a test run that cannot run it binds a tool of a lost source.
  expect(asked("b_one", "b/one")).toBe(true);
});

it("takes a list that lacks a tool as it is, and grants nothing of the missing one", () => {
  const { policy } = recordedTools(graph, terms, [{ ...one, tools: [], grants: [] }, lost]);
  const target = { kind: "host", contract: toolOf("a/one").contract } as const;
  expect(policy(root, { alias: "a_one", target: "a/one" }, target)).toBe(false);
});

it("says of the host's own approval alone that it asks a person, and not in what is stored", async () => {
  const approval = "approval/request";
  const marksOf = async (hosts: string[], name: string) => {
    const reached = graphOf(taskOf("root", [...hosts, name]));
    const pinned = currentTerms(reached, {
      tools: hosts.map(host => toolOf(host)),
      policy: () => true,
      connections: { identity: () => identity },
    });
    const listing = pinned.sources.map<Listed>(source => ({
      name: source.name,
      status: "listed",
      tools: [storedTool(toolOf(name))],
      grants: [decided(name.replaceAll("/", "_"), name)],
    }));
    const { tools, sources } = recordedTools(reached, pinned, listing);
    expect(tools.map(storedTool)).toStrictEqual(pinned.hosts);
    const ofSource = (await sources[0]?.list(new AbortController().signal)) ?? [];
    return [...tools, ...ofSource].map(tool => [tool.contract.name, tool.asksPerson]);
  };
  await expect(marksOf(["kv/get", approval], "a/approval/request")).resolves.toEqual([
    ["kv/get", undefined],
    [approval, true],
    ["a/approval/request", undefined],
  ]);
  // A connection can have the very name in a run that lacks the host's own.
  await expect(marksOf(["kv/get"], approval)).resolves.toEqual([
    ["kv/get", undefined],
    [approval, undefined],
  ]);
});

it.each<[string, readonly Listing[]]>([
  ["without a source of the terms", [one]],
  ["with a source more", [one, lost, { name: "c", status: "unavailable" }]],
  ["in another order", [lost, one]],
  ["of a source that had no working connection", [one, { ...one, name: "b", tools: [], grants: [] }]],
  ["with a tool that nothing binds", [{ ...one, tools: [...one.tools, storedTool(toolOf("a/two"))] }, lost]],
  ["without the decision of a binding", [{ ...one, grants: one.grants.slice(0, 1) }, lost]],
  ["with a decision for a tool that is missing", [{ ...one, tools: [] }, lost]],
])("a listing %s is refused", (_, listing) => {
  expect(() => recordedTools(graph, terms, listing)).toThrow("record_invalid: the listing is of other terms");
});

it("a name beside the host's own tools is no source that a run binds, and can have listed nothing", () => {
  const mixed = graphOf(taskOf("root", ["kv/get", "kv/missing", "b/one"]));
  const kv = { name: "kv", identity: null };
  const pinned = { ...terms, sources: [kv, { name: "b", identity: null }] };
  const { tools, sources } = recordedTools(mixed, pinned, [{ name: "kv", status: "unavailable" }, lost]);
  expect(tools.map(storedTool)).toEqual(terms.hosts);
  expect(sources.map(({ name }) => name)).toEqual(["b"]);
  const listed: Listed = {
    name: "kv",
    status: "listed",
    tools: [storedTool(toolOf("kv/missing"))],
    grants: [decided("kv_missing", "kv/missing")],
  };
  expect(() => recordedTools(mixed, pinned, [listed, lost])).toThrow("record_invalid: the listing is of other terms");
  const connected = {
    ...pinned,
    sources: [
      { ...kv, identity },
      { name: "b", identity: null },
    ],
  };
  expect(() => recordedTools(mixed, connected, [listed, lost])).toThrow("record_invalid: the terms are of other tasks");
});

it("terms of other tasks are refused", () => {
  const others = { ...terms, grants: [decided("other", "kv/get")] };
  expect(() => recordedTools(graph, others, [one, lost])).toThrow("record_invalid: the terms are of other tasks");
});
