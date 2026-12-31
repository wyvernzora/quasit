import { expect, it } from "vitest";

import { ReplayError, ToolError } from "@quasit/core";

import { digestOf, type PrivateCall, privateOperations } from "../../../src/durable/private/operations.js";

const start = Date.UTC(2030, 0, 1);
const claim = (path: string, at: number, ...keys: string[]): PrivateCall => ({
  ...{ path, at, tool: "lease/claim" },
  input: { entries: keys.map(key => ({ key })), ttlSeconds: 60 },
});
const release = (path: string, at: number, ...keys: string[]): PrivateCall => ({
  ...{ path, at, tool: "lease/release" },
  input: { keys },
});
const id = expect.stringMatching(/^[0-9a-f-]{36}$/) as string;

it("a call leaves what it did, in the order in which it was applied and at the instant it was issued", async () => {
  const operations = privateOperations();
  // Issued first, but applied only after what another task called meanwhile.
  await operations.apply(claim("0/0/0", start + 5, "a", "b", "a"));
  await expect(operations.apply(claim("0/1", start, "a"))).resolves.toEqual({ claimed: [] });
  await operations.apply(release("0/2", start + 9, "b", "c"));
  const first = operations.receiptOf("0/0/0");
  expect(first).toEqual({
    ...{ at: start + 5, order: 0, outcome: { status: "succeeded", digest: digestOf({ claimed: ["a", "b"] }) } },
    acquired: [
      { key: "a", id, expiresAt: start + 60_005, position: 0 },
      { key: "b", id, expiresAt: start + 60_005, position: 1 },
    ],
  });
  expect(operations.receiptOf("0/1")).toEqual({
    ...{ at: start, order: 1, outcome: { status: "succeeded", digest: digestOf({ claimed: [] }) } },
    acquired: [],
  });
  const released = [{ key: "b", id: first?.acquired?.[1]?.id }];
  expect(operations.receiptOf("0/2")).toMatchObject({ order: 2, released });
});

it("a call that the tool rejects was applied all the same, and is not told apart from it to its task", async () => {
  const operations = privateOperations();
  await expect(operations.apply(claim("0/0", start, "\0"))).rejects.toThrow(ToolError);
  expect(operations.receiptOf("0/0")).toEqual({ at: start, order: 0, outcome: { status: "failed", error: "tool" } });
});

it("what is stored of a call has to be what was applied for it, and is asked for once", async () => {
  const operations = privateOperations();
  await operations.apply(claim("0/0", start, "a"));
  const receipt = operations.receiptOf("0/0");
  for (const other of [undefined, { ...receipt, order: 1 }, { ...receipt, acquired: [] }]) {
    expect(() => {
      operations.settle("0/0", other as typeof receipt);
    }).toThrow(ReplayError);
  }
  operations.settle("0/0", structuredClone(receipt));
  expect(operations.receiptOf("0/0")).toBeUndefined();
  operations.settle("0/1", undefined);
});
