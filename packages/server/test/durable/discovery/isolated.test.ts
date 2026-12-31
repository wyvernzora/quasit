import { expect, it, vi } from "vitest";

import { type HostTool, inMemoryKeyValueStore, inMemoryLeaseStore, ToolError, type ToolPolicy } from "@quasit/core";

import { currentTerms, storedTool } from "../../../dist/durable/admission/terms.js";
import { type Isolating, isolatedCalls, type RestrictedReader } from "../../../dist/durable/discovery/isolated.js";
import { keyValueTools } from "../../../dist/engine/tools/key-value.js";
import { leaseTools } from "../../../dist/engine/tools/lease.js";
import { timeLeft } from "../../support/durable/clock.ts";
import { graphOf, taskOf, toolOf } from "../../support/durable/graph.ts";

const own = [...leaseTools(inMemoryLeaseStore()), ...keyValueTools(inMemoryKeyValueStore())];
const ownNames = own.map(({ contract }) => contract.name);
const root = taskOf("root", ["a/one", "a/two", "away/one", ...ownNames]);
const connections = { identity: (name: string) => (name === "away" ? null : "0".repeat(64)) };
const terms = currentTerms(graphOf(root), { tools: own, policy: () => true, connections }, "private");
const refusal = new ToolError("Tool unavailable or no longer permitted");

/** A source says of its tool that it only reads, which counts for nothing. */
const listed = (name: string): HostTool =>
  own.find(({ contract }) => contract.name === name) ?? toolOf(name, { driver: "http", readOnly: true });

/** Calls of a test run, for whose `targets` there are readers that count what they are asked. */
function calling(targets: readonly string[], given: Partial<Isolating> = {}) {
  const read = vi.fn(() => Promise.resolve({ from: "outside" }));
  const readers = new Map<string, RestrictedReader>(targets.map(name => [name, { ...storedTool(listed(name)), read }]));
  const stop = vi.fn();
  const attempt = { checkOwner: () => Promise.resolve(), clock: timeLeft(600_000), stop };
  const decorate = isolatedCalls({ terms, policy: () => true, live: targets, readers, ...attempt, ...given });
  const call = (target: string, tool = listed(target)) => {
    const binding = root.manifest.tools?.find(one => one.target === target) ?? { alias: "none", target };
    return decorate(root, binding, tool).execute({ n: 1 }, new AbortController().signal, () => undefined);
  };
  return { call, read, stop };
}

it("a test run reads outside once, by the reader of the very target that its plan names", async () => {
  const { call, read } = calling(["a/one"]);
  await expect(call("a/one")).resolves.toEqual({ from: "outside" });
  expect(read.mock.calls).toEqual([[{ n: 1 }, expect.any(AbortSignal)]]);
  await expect(call("a/two")).rejects.toStrictEqual(refusal);
  expect(read).toHaveBeenCalledOnce();
});

it.each<[string, string, Partial<Isolating>]>([
  ["its plan names no target", "a/one", { live: [] }],
  ["its plan names another target of the source", "a/one", { live: ["a/two"] }],
  ["its plan has a pattern", "a/one", { live: ["a/*", "*", "a/"] }],
  ["there is no reader", "a/one", { readers: new Map() }],
  ["the server gives it none", "a/one", { readers: undefined as never }],
  ["there is a reader of a pattern", "a/one", { readers: new Map([["a/*", { ...listed("a/one"), read: vi.fn() }]]) }],
  ["it was admitted without the connection", "away/one", {}],
  ["it was admitted without the source", "a/one", { terms: { ...terms, sources: [] } }],
  ["its terms are for the server's own state", "a/one", { terms: { ...terms, state: "server" } }],
  ["the policy grants its binding no more", "a/one", { policy: (_, { alias }) => alias !== "a_one" }],
])("a call of a test run reads nothing outside if %s", async (_, target, given) => {
  const { call, read } = calling(["a/one", "away/one"], given);
  await expect(call(target)).rejects.toStrictEqual(refusal);
  expect(read).not.toHaveBeenCalled();
});

it("a reader of another contract than the run recorded reads nothing", async () => {
  const { call, read } = calling(["a/one"]);
  await expect(call("a/one", toolOf("a/one", { driver: "http" }))).rejects.toStrictEqual(refusal);
  expect(read).not.toHaveBeenCalled();
});

it("a policy that is revoked while the owner is checked lets nothing be read", async () => {
  let isRevoked = false;
  const policy: ToolPolicy = () => !isRevoked;
  const checkOwner = () => {
    isRevoked = true;
    return Promise.resolve();
  };
  const { call, read } = calling(["a/one"], { policy, checkOwner });
  await expect(call("a/one")).rejects.toStrictEqual(refusal);
  expect(read).not.toHaveBeenCalled();
});

it("a test run that has another owner is stopped before it reads", async () => {
  const lost = new Error("another execution owns the run");
  const { call, read, stop } = calling(["a/one"], { checkOwner: () => Promise.reject(lost) });
  await expect(call("a/one")).rejects.toBe(lost);
  expect(stop.mock.calls).toEqual([[lost]]);
  expect(read).not.toHaveBeenCalled();
});

it.each(ownNames)("a test run is refused %s, even with a reader of that name and a source beside it", async name => {
  const sources = ["kv", "lease"].map(source => ({ name: source, identity: "0".repeat(64) }));
  const { call, read } = calling([name], { terms: { ...terms, sources } });
  await expect(call(name)).rejects.toStrictEqual(refusal);
  expect(read).not.toHaveBeenCalled();
});

it.each(ownNames)("a test run is refused %s by its name, though its terms say that it is a source's", async name => {
  const sources = ["kv", "lease"].map(source => ({ name: source, identity: "0".repeat(64) }));
  const { call, read } = calling([name], { terms: { ...terms, hosts: [], sources } });
  await expect(call(name)).rejects.toStrictEqual(refusal);
  expect(read).not.toHaveBeenCalled();
});
