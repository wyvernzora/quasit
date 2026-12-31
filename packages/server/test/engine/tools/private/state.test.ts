import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { codes, type Json, ToolError } from "@quasit/core";

import {
  type PrivateOperation,
  type PrivateToolState,
  privateToolState,
} from "../../../../src/engine/tools/private/state.js";

const start = Date.UTC(2030, 0, 1);
const seconds = (count: number) => start + count * 1000;

// The process's clock stands hours past every expiry here, as it may when a stopped run is evaluated again.
beforeEach(() => {
  vi.useFakeTimers({ now: seconds(36_000) });
});
afterEach(() => {
  vi.useRealTimers();
});

const claim = (at: number, keys: string[], ttlSeconds = 60): PrivateOperation => ({
  tool: "lease/claim",
  input: { entries: keys.map(key => ({ key })), ttlSeconds },
  at,
});
const release = (at: number, ...keys: string[]): PrivateOperation => ({ tool: "lease/release", input: { keys }, at });
const set = (at: number, key: string, value: Json, ttlSeconds?: number): PrivateOperation => ({
  tool: "kv/set",
  input: { namespace: "notes", key, value, ...(ttlSeconds !== undefined && { ttlSeconds }) },
  at,
});
const get = (at: number, key: string, namespace = "notes"): PrivateOperation => ({
  tool: "kv/get",
  input: { namespace, key },
  at,
});
const remove = (at: number, key: string): PrivateOperation => ({
  tool: "kv/delete",
  input: { namespace: "notes", key },
  at,
});

/** Execute the operations for the first time. Gives their outputs, and the operations as they are read back. */
async function execute(state: PrivateToolState, operations: PrivateOperation[]) {
  const outputs = [];
  const recorded: PrivateOperation[] = [];
  for (const operation of operations) {
    const { output, ...record } = await state.apply(operation);
    outputs.push(output);
    recorded.push({ ...operation, ...record });
  }
  return { outputs, recorded };
}

/** A new state to which the recorded operations were applied again. */
async function rebuilt(recorded: PrivateOperation[]) {
  const state = privateToolState();
  for (const operation of recorded) {
    await state.apply(operation);
  }
  return state;
}

it("ends leases and entries exactly at their recorded expiry, whatever the process's clock says", async () => {
  const { recorded } = await execute(privateToolState(), [claim(start, ["a"]), set(seconds(5), "seen", 1, 60)]);
  const state = await rebuilt(recorded);
  const { outputs } = await execute(state, [
    claim(seconds(60) - 1, ["a"]),
    claim(seconds(60), ["a"]),
    get(seconds(65) - 1, "seen"),
    get(seconds(65), "seen"),
  ]);
  expect(outputs).toEqual([{ claimed: [] }, { claimed: ["a"] }, { found: true, value: 1 }, { found: false }]);
});

it("keeps the leases and entries of two test runs apart", async () => {
  const first = privateToolState();
  const second = privateToolState();
  await execute(first, [claim(start, ["a"]), set(start, "seen", "first")]);
  const other = await execute(second, [get(start, "seen"), claim(start, ["a"]), set(start, "seen", "second")]);
  expect(other.outputs).toEqual([{ found: false }, { claimed: ["a"] }, {}]);

  await execute(second, [release(seconds(1), "a"), remove(seconds(1), "seen")]);
  const { outputs } = await execute(first, [claim(seconds(2), ["a"]), get(seconds(2), "seen")]);
  expect(outputs).toEqual([{ claimed: [] }, { found: true, value: "first" }]);
});

it("leaves a key that was won again to its new holder when the earlier release is read back", async () => {
  const state = privateToolState();
  const { recorded } = await execute(state, [claim(start, ["a"]), release(seconds(1), "a"), claim(seconds(10), ["a"])]);
  const [first, stale, second] = recorded as [PrivateOperation, PrivateOperation, PrivateOperation];
  expect(stale.released).toEqual([{ key: "a", id: first.acquired?.[0]?.id }]);
  expect(second.acquired?.[0]?.id).not.toBe(first.acquired?.[0]?.id);

  await state.apply({ ...stale, at: seconds(20) });
  const { outputs } = await execute(state, [claim(seconds(70) - 1, ["a"]), claim(seconds(70), ["a"])]);
  expect(outputs).toEqual([{ claimed: [] }, { claimed: ["a"] }]);
});

it("gives a rebuilt lease its recorded id, so that a later release names the same win", async () => {
  const { recorded } = await execute(privateToolState(), [claim(start, ["a", "b"])]);
  const state = await rebuilt(recorded);
  const { outputs, recorded: next } = await execute(state, [
    release(seconds(1), "b", "b", "unknown"),
    claim(seconds(2), ["a", "b"]),
  ]);
  expect(next[0]?.released).toEqual([{ key: "b", id: recorded[0]?.acquired?.[1]?.id }]);
  expect(outputs).toEqual([{}, { claimed: ["b"] }]);
});

it("frees a key again when its release is read back", async () => {
  const { recorded } = await execute(privateToolState(), [claim(start, ["a"]), release(seconds(1), "a")]);
  const { output } = await (await rebuilt(recorded)).apply(claim(seconds(2), ["a"]));
  expect(output).toEqual({ claimed: ["a"] });
});

it("keeps a held key whose release is read back with a record that names nothing", async () => {
  const state = privateToolState();
  await state.apply(claim(start, ["a"]));
  await state.apply({ ...release(seconds(1), "a"), released: [] });
  const { output } = await state.apply(claim(seconds(2), ["a"]));
  expect(output).toEqual({ claimed: [] });
});

it("refuses to make up an id for a win that the record of its claim does not name", async () => {
  const unnamed = privateToolState().apply({ ...claim(start, ["a"]), acquired: [] });
  await expect(unnamed).rejects.toMatchObject({ code: codes.internal });
});

it("holds nothing after a claim it refused, neither a new key nor one whose lease had expired", async () => {
  const state = privateToolState();
  const { recorded } = await execute(state, [claim(start, ["a"])]);
  const refused = state.apply({ ...claim(seconds(60), ["a", "b"]), acquired: [] });
  await expect(refused).rejects.toMatchObject({ code: codes.internal });

  const { outputs } = await execute(state, [
    claim(seconds(61), ["a", "b"]),
    { ...release(seconds(62), "a", "b"), released: recorded[0]?.acquired ?? [] },
    { ...release(seconds(63), "a", "b"), released: [] },
    claim(seconds(64), ["a", "b"]),
  ]);
  expect(outputs).toEqual([{ claimed: ["a", "b"] }, {}, {}, { claimed: [] }]);
});

it("leaves a held key alone when it refuses a claim whose record names only some of its wins", async () => {
  const state = privateToolState();
  const { recorded } = await execute(state, [claim(start, ["held"])]);
  const acquired = [{ key: "a", id: "recorded", expiresAt: seconds(61), position: 1 }];
  const refused = state.apply({ ...claim(seconds(1), ["held", "a", "b"]), acquired });
  await expect(refused).rejects.toMatchObject({ code: codes.internal });

  const { outputs, recorded: next } = await execute(state, [
    claim(seconds(2), ["held"]),
    release(seconds(3), "held", "a"),
    claim(seconds(4), ["held", "a", "b"]),
  ]);
  expect(next[1]?.released).toEqual([{ key: "held", id: recorded[0]?.acquired?.[0]?.id }]);
  expect(outputs).toEqual([{ claimed: [] }, {}, { claimed: ["held", "a", "b"] }]);
});

it("answers a claim in entry order and records where its input first names each key", async () => {
  const state = privateToolState();
  await state.apply(claim(start, ["held"]));
  const entries = [{ key: "z" }, { key: "held" }, { key: "z", value: 1 }, { key: "a", value: -0 }, { key: "b" }];
  const input = { entries, ttlSeconds: 30, limit: 2 };
  const { output, acquired } = await state.apply({ tool: "lease/claim", input, at: seconds(1) });
  expect(output).toStrictEqual({ claimed: ["z", -0] });
  const id = expect.any(String) as string;
  expect(acquired).toEqual([
    { key: "z", id, expiresAt: seconds(31), position: 0 },
    { key: "a", id, expiresAt: seconds(31), position: 3 },
  ]);
});

it("rebuilds the entries that repeated sets and deletes left, with the pages of a prefix listing", async () => {
  const uninterrupted = privateToolState();
  const { recorded } = await execute(uninterrupted, [
    set(start, "x:b", 1, 10),
    set(seconds(1), "x:b", { zero: -0, list: [2, 1] }),
    set(seconds(2), "x:\u{1f600}", "last"),
    set(seconds(2), "x:\uffff", "third"),
    set(seconds(3), "x:gone", 1),
    remove(seconds(4), "x:gone"),
    set(seconds(5), "x:a", null),
    set(seconds(5), "y", "outside the prefix"),
  ]);
  const page = (after?: string): PrivateOperation => ({
    tool: "kv/list",
    input: { namespace: "notes", prefix: "x:", limit: 2, ...(after !== undefined && { after }) },
    at: seconds(20),
  });
  const reads = [page(), page("x:b"), get(seconds(20), "x:b"), get(seconds(20), "x:b", "other")];
  const expected = await execute(uninterrupted, reads);
  const { outputs } = await execute(await rebuilt(recorded), reads);
  expect(outputs).toStrictEqual(expected.outputs);
  expect(outputs).toMatchObject([
    { entries: [{ key: "x:a" }, { key: "x:b" }], next: "x:b" },
    { entries: [{ key: "x:\uffff" }, { key: "x:\u{1f600}" }] },
    { found: true, value: { list: [2, 1] } },
    { found: false },
  ]);
  expect(outputs[1]).not.toHaveProperty("next");
});

it("refuses a key that is not valid text as the tool does and changes nothing", async () => {
  const state = privateToolState();
  await state.apply(claim(start, ["a"]));
  await expect(state.apply(claim(seconds(1), ["b", "\0"]))).rejects.toThrow(ToolError);
  await expect(state.apply(release(seconds(1), "a", "\0"))).rejects.toThrow(ToolError);
  const { outputs } = await execute(state, [claim(seconds(2), ["a", "b"])]);
  expect(outputs).toEqual([{ claimed: ["b"] }]);
});

it("applies operations that overlap in the order of their calls, each at its own instant", async () => {
  const state = privateToolState();
  const outcomes = await Promise.all([
    state.apply(claim(start, ["a"], 1)),
    state.apply(release(seconds(0.5), "a")),
    state.apply(claim(seconds(0.75), ["a"], 1)),
    state.apply(claim(seconds(1), ["a"], 1)),
  ]);
  expect(outcomes.map(({ output }) => output)).toEqual([{ claimed: ["a"] }, {}, { claimed: ["a"] }, { claimed: [] }]);
  expect(outcomes[1].released).toEqual([{ key: "a", id: outcomes[0].acquired?.[0]?.id }]);
});
