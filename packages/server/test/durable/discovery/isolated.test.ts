import { expect, it, vi } from "vitest";

import {
  type HostTool,
  inMemoryKeyValueStore,
  inMemoryLeaseStore,
  type IssuedCall,
  ToolError,
  type ToolPolicy,
} from "@quasit/core";

import { currentTerms, storedTool } from "../../../dist/durable/admission/terms.js";
import { type Isolating, isolatedCalls, type RestrictedReader } from "../../../dist/durable/discovery/isolated.js";
import { privateOperations } from "../../../dist/durable/private/operations.js";
import { keyValueTools } from "../../../dist/engine/tools/key-value.js";
import { leaseTools } from "../../../dist/engine/tools/lease.js";
import { timeLeft } from "../../support/durable/clock.ts";
import { fenced } from "../../support/durable/fence.ts";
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

const issued: IssuedCall = { path: "0/3", at: 5 };
/** What core tells of a call, if it is not what the run recorded, it tells no place or the caller can be stopped. */
interface Told {
  readonly tool?: HostTool;
  readonly isPlaced?: boolean;
  readonly signal?: AbortSignal;
}

/** Calls of a test run, for whose `targets` there are readers that count what they are asked. */
function calling(targets: readonly string[], given: Partial<Isolating> = {}) {
  const read = vi.fn(() => Promise.resolve({ from: "outside" }));
  const readers = new Map<string, RestrictedReader>(targets.map(name => [name, { ...storedTool(listed(name)), read }]));
  const stop = vi.fn();
  const applied = vi.fn<Isolating["operations"]["apply"]>(() => Promise.resolve({ from: "private" }));
  const attempt = { checkOwner: () => Promise.resolve(), clock: timeLeft(600_000), stop, fence: fenced().fence };
  const decorate = isolatedCalls({
    terms,
    policy: () => true,
    live: targets,
    readers,
    operations: {
      apply: async (call, refuse) => {
        refuse?.();
        return applied(call);
      },
    },
    ...attempt,
    ...given,
  });
  const call = (
    target: string,
    { tool = listed(target), isPlaced = true, signal = new AbortController().signal }: Told = {},
  ) => {
    const binding = root.manifest.tools?.find(one => one.target === target) ?? { alias: "none", target };
    return decorate(root, binding, tool).execute({ n: 1 }, signal, () => undefined, isPlaced ? issued : undefined);
  };
  return { call, read, applied, stop };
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
  await expect(call("a/one", { tool: toolOf("a/one", { driver: "http" }) })).rejects.toStrictEqual(refusal);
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

/** As if the server had sources of the names of its own tools. */
const beside = ["kv", "lease"].map(source => ({ name: source, identity: "0".repeat(64) }));

it.each(ownNames)("%s acts once on the private state, at its own instant, though a reader has its name", async name => {
  const { call, read, applied } = calling([name], { terms: { ...terms, sources: beside } });
  await expect(call(name)).resolves.toEqual({ from: "private" });
  expect(applied.mock.calls).toEqual([[{ ...issued, tool: name, input: { n: 1 } }]]);
  expect(read).not.toHaveBeenCalled();
});

const lost = new Error("another execution owns the run");

it.each<[string, Partial<Isolating>, string?]>([
  ["its plan names no target", { live: [] }],
  ["its plan names others of them", { live: ["kv/get", "lease/claim"] }],
  ["its plan has a pattern", { live: ["kv/*", "*", "kv/"] }],
  ["its terms are for the server's own state", { terms: { ...terms, state: "server" } }],
  ["its terms say that it is a source's", { terms: { ...terms, hosts: [], sources: beside } }],
  ["the policy grants its binding no more", { policy: (_, { alias }) => alias !== "kv_set" }],
  ["another execution owns the run", { checkOwner: () => Promise.reject(lost) }, lost.message],
  ["the time of the run is over", { clock: timeLeft(0) }, "The time of the run is over"],
])("a call of a test run changes no private state if %s", async (_, given, message = refusal.message) => {
  const { call, read, applied } = calling(["kv/set"], given);
  await expect(call("kv/set")).rejects.toThrow(message);
  expect(applied).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
});

it("a call whose caller is stopped while another has the turn changes no private state", async () => {
  const operations = privateOperations(() => 0);
  const caller = new AbortController();
  const apply: Isolating["operations"]["apply"] = (call, refuse) => {
    void operations.apply({ ...call, path: "0/0", input: { namespace: "notes", key: "one", value: 1 } });
    const waiting = operations.apply(call, refuse);
    caller.abort(new Error("stopped"));
    return waiting;
  };
  const { call } = calling(["kv/set"], { operations: { apply } });
  await expect(call("kv/set", { signal: caller.signal })).rejects.toThrow("stopped");
  expect(operations.receiptOf("0/0")).toMatchObject({ outcome: { status: "succeeded" } });
  expect(operations.receiptOf(issued.path)).toBeUndefined();
});

it.each(["kv/set", "a/one"])(
  "a call of %s whose gate closes does nothing, and fails once it is stopped",
  async name => {
    const { fence, close } = fenced();
    const { call, read, applied, stop } = calling([name], { fence, checkOwner: close });
    const caller = new AbortController();
    const settled = vi.fn();
    call(name, { signal: caller.signal }).then(settled, settled);
    await new Promise(resolve => setImmediate(resolve));
    expect([settled, read, applied, stop].flatMap(({ mock }) => mock.calls)).toEqual([]);
    const stopped = new Error("the run was cancelled");
    caller.abort(stopped);
    await expect.poll(() => settled.mock.calls).toEqual([[stopped]]);
  },
);

it("a tool of another contract than the server's changes no private state", async () => {
  const { call, applied } = calling(["kv/set"]);
  await expect(call("kv/set", { tool: { ...listed("kv/set"), readOnly: true } })).rejects.toStrictEqual(refusal);
  expect(applied).not.toHaveBeenCalled();
});

it("a call that has no recorded instant changes no private state", async () => {
  const { call, applied } = calling(["kv/set"]);
  await expect(call("kv/set", { isPlaced: false })).rejects.toStrictEqual(refusal);
  expect(applied).not.toHaveBeenCalled();
});
