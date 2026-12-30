import { expect, it, vi } from "vitest";

import type { ToolPolicy } from "@quasit/core";

import { currentTerms, refuseOtherTerms } from "../../../src/durable/admission/terms.js";
import type { Terms } from "../../../src/durable/frames/kinds.js";
import { graphOf, taskOf, toolOf } from "../../support/durable/graph.js";
import { refused } from "../../support/durable/refused.js";

const identity = "0123456789abcdef".repeat(4);
const granting = { policy: () => true, connections: { identity: () => null } };

it("holds each tool of the host's own that a task binds, once, in the order the run reaches them", () => {
  const read = toolOf("kv/get", { driver: "host", schemaTier: "strict", readOnly: true });
  const foreign = toolOf("bare", { driver: "other", schemaTier: "foreign" });
  const plain = toolOf("plain");
  const root = taskOf("root", ["bare", "step", "kv/get"]);
  const graph = graphOf(root, taskOf("step", ["plain", "bare"]));
  const { hosts } = currentTerms(graph, { ...granting, tools: [toolOf("unused"), plain, read, foreign] });
  expect(hosts).toStrictEqual([
    { contract: foreign.contract, driver: "other", schemaTier: "foreign" },
    { contract: read.contract, driver: "host", schemaTier: "strict", readOnly: true },
    { contract: plain.contract, driver: "host", schemaTier: "strict" },
  ]);
});

it("holds the policy's answer of then for each binding of its own", () => {
  const tool = toolOf("kv/get");
  const contract = structuredClone(tool.contract);
  const root = taskOf("root", [
    { alias: "open", target: "kv/get", with: { namespace: "a" } },
    { alias: "shut", target: "kv/get" },
    "step",
  ]);
  const step = taskOf("step", [
    { alias: "open", target: "kv/get" },
    { alias: "shut", target: "kv/get", with: { namespace: "b" } },
  ]);
  let isRevoked = false;
  const policy = vi.fn<ToolPolicy>((_, binding, { kind }) => !isRevoked && (kind === "task" || !!binding.with));
  const terms = currentTerms(graphOf(root, step), { ...granting, policy, tools: [tool] });
  isRevoked = true;
  tool.contract.input.type = "array";
  const { revision: rootRevision } = root;
  const { revision: stepRevision } = step;
  expect(terms.grants).toStrictEqual([
    { callerRevision: rootRevision, alias: "open", target: "kv/get", allowed: true },
    { callerRevision: rootRevision, alias: "shut", target: "kv/get", allowed: false },
    { callerRevision: rootRevision, alias: "step", target: "step", allowed: true },
    { callerRevision: stepRevision, alias: "open", target: "kv/get", allowed: false },
    { callerRevision: stepRevision, alias: "shut", target: "kv/get", allowed: true },
  ]);
  expect(terms.hosts[0]?.contract).toEqual(contract);
  const { name, description, input, output } = step.manifest;
  const child = { kind: "task", revision: stepRevision, contract: { name, description, input, output } };
  expect(policy.mock.calls.map(([, { alias }, { kind }]) => `${alias} ${kind}`)).toEqual([
    ...["open host", "shut host", "step task", "open host", "shut host"],
  ]);
  expect(policy.mock.calls[2]?.[2]).toEqual(child);
});

it("takes nothing but true for a grant", () => {
  const policy = (() => "yes") as unknown as ToolPolicy;
  const { grants } = currentTerms(graphOf(taskOf("root", ["kv/get"])), {
    ...granting,
    policy,
    tools: [toolOf("kv/get")],
  });
  expect(grants.map(({ allowed }) => allowed)).toEqual([false]);
});

it("holds each other source once, with the connection it was then, and decides nothing of its tools", () => {
  const policy = vi.fn(() => true);
  const identities = new Map([["tickets", identity]]);
  const connections = { identity: (name: string) => identities.get(name) ?? null };
  const root = taskOf("root", ["tickets/b", "step", "gone/a", "missing"]);
  const graph = graphOf(root, taskOf("step", ["tickets/a", "tickets/b"]));
  const terms = currentTerms(graph, { policy, connections, tools: [] });
  identities.set("gone", identity);
  expect(terms.sources).toStrictEqual([
    { name: "tickets", identity },
    { name: "gone", identity: null },
  ]);
  expect(terms.grants.map(({ target }) => target)).toEqual(["step"]);
  expect(policy).toHaveBeenCalledOnce();
});

it("asks no connection for a name of a task, nor for one beside the host's own tools", () => {
  const identityOf = vi.fn(() => identity);
  const root = taskOf("root", ["jobs/step", "kv/get", "kv/none", "bare"]);
  const host = { ...granting, connections: { identity: identityOf }, tools: [toolOf("kv/get")] };
  const { sources, grants } = currentTerms(graphOf(root, taskOf("jobs/step")), host);
  expect(sources).toEqual([{ name: "kv", identity: null }]);
  expect(identityOf).not.toHaveBeenCalled();
  expect(grants.map(({ target }) => target)).toEqual(["jobs/step", "kv/get"]);
});

it("asks no connection for a name beside a tool of the host's own that no task binds", () => {
  const identityOf = vi.fn(() => identity);
  const host = { ...granting, connections: { identity: identityOf }, tools: [toolOf("kv/get")] };
  const { hosts, sources } = currentTerms(graphOf(taskOf("root", ["kv/missing"])), host);
  expect(hosts).toEqual([]);
  expect(sources).toEqual([{ name: "kv", identity: null }]);
  expect(identityOf).not.toHaveBeenCalled();
});

it("holds the tool of a name that a task has too, and decides nothing of what is ambiguous", () => {
  const graph = graphOf(taskOf("root", ["kv/get"]), taskOf("kv/get"));
  const terms = currentTerms(graph, { ...granting, tools: [toolOf("kv/get")] });
  expect(terms.hosts.map(({ contract }) => contract.name)).toEqual(["kv/get"]);
  expect(terms.grants).toEqual([]);
  expect(terms.sources).toEqual([]);
  expect(() => {
    refuseOtherTerms(graph, terms);
  }).not.toThrow();
});

it("refuses two tools of one name", () => {
  const host = { ...granting, tools: [toolOf("kv/get"), toolOf("kv/get")] };
  expect(() => currentTerms(graphOf(taskOf("root")), host)).toThrow("Duplicate host tool");
});

const graph = graphOf(
  taskOf("root", ["kv/get", "tickets/a", "step"]),
  taskOf("step", ["kv/get", "kv/list", "kv/none"]),
);
const own = currentTerms(graph, { ...granting, tools: [toolOf("kv/get"), toolOf("kv/list")] });
const others = own.grants.slice(1);
const first = { callerRevision: taskOf("root").revision, alias: "kv_get", target: "kv/get", allowed: true };

it("are those of the tasks they were made for", () => {
  expect(own.grants[0]).toEqual(first);
  expect(() => {
    refuseOtherTerms(graph, own);
  }).not.toThrow();
});

it.each<[string, Partial<Terms>]>([
  ["without a decision", { grants: others }],
  ["with a decision for another alias", { grants: [{ ...first, alias: "other" }, ...others] }],
  ["with a decision for another task", { grants: [{ ...first, callerRevision: identity }, ...others] }],
  ["with a decision for another target", { grants: [{ ...first, target: "kv/list" }, ...others] }],
  ["with one decision more", { grants: [...own.grants, { ...first, alias: "tickets_a", target: "tickets/a" }] }],
  ["without a tool", { hosts: own.hosts.slice(1) }],
  [
    "with a tool that no task binds",
    { hosts: [...own.hosts, { contract: toolOf("a").contract, driver: "host", schemaTier: "strict" }] },
  ],
  ["without its sources", { sources: [] }],
  ["without the source beside the host's own tools", { sources: own.sources.slice(0, 1) }],
  [
    "with a connection beside the host's own tools",
    { sources: [...own.sources.slice(0, 1), { name: "kv", identity }] },
  ],
  ["with a source that no task names", { sources: [...own.sources, { name: "other", identity: null }] }],
])("are refused %s", (_, changed) => {
  const refusal = refused(() => {
    refuseOtherTerms(graph, { ...own, ...changed });
  });
  expect(refusal.message).toBe("record_invalid: the terms are of other tasks");
});
