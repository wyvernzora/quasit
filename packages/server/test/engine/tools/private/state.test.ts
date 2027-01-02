import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { type Json, ToolError } from "@quasit/core";

import {
  type PrivateOperation,
  type PrivateToolState,
  privateToolState,
} from "../../../../src/engine/tools/private/state.js";

const start = Date.UTC(2030, 0, 1);
const seconds = (count: number) => start + count * 1000;

// The process's clock stands hours past every expiry here, and decides nothing.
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

/** Execute the operations, and give their outputs. */
async function execute(state: PrivateToolState, operations: PrivateOperation[]) {
  const outputs = [];
  for (const operation of operations) {
    outputs.push((await state.apply(operation)).output);
  }
  return outputs;
}

it("ends leases and entries exactly at their expiry, whatever the process's clock says", async () => {
  const outputs = await execute(privateToolState(), [
    claim(start, ["a"]),
    set(seconds(5), "seen", 1, 60),
    claim(seconds(60) - 1, ["a"]),
    claim(seconds(60), ["a"]),
    get(seconds(65) - 1, "seen"),
    get(seconds(65), "seen"),
  ]);
  expect(outputs.slice(2)).toEqual([{ claimed: [] }, { claimed: ["a"] }, { found: true, value: 1 }, { found: false }]);
});

it("keeps the leases and entries of two test runs apart", async () => {
  const first = privateToolState();
  const second = privateToolState();
  await execute(first, [claim(start, ["a"]), set(start, "seen", "first")]);
  const other = await execute(second, [get(start, "seen"), claim(start, ["a"]), set(start, "seen", "second")]);
  expect(other).toEqual([{ found: false }, { claimed: ["a"] }, {}]);

  await execute(second, [release(seconds(1), "a"), remove(seconds(1), "seen")]);
  const outputs = await execute(first, [claim(seconds(2), ["a"]), get(seconds(2), "seen")]);
  expect(outputs).toEqual([{ claimed: [] }, { found: true, value: "first" }]);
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

it("refuses a key that is not valid text as the tool does and changes nothing", async () => {
  const state = privateToolState();
  await state.apply(claim(start, ["a"]));
  await expect(state.apply(claim(seconds(1), ["b", "\0"]))).rejects.toThrow(ToolError);
  await expect(state.apply(release(seconds(1), "a", "\0"))).rejects.toThrow(ToolError);
  const outputs = await execute(state, [claim(seconds(2), ["a", "b"])]);
  expect(outputs).toEqual([{ claimed: ["b"] }]);
});
