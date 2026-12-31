import { expect, it } from "vitest";

import { type JsonObject, ReplayError, ToolError } from "@quasit/core";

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
const kv = (name: string, path: string, at: number, input: JsonObject): PrivateCall => ({
  ...{ path, at, tool: `kv/${name}` },
  input: { namespace: "notes", ...input },
});
/** A clock behind every call, each of which then has its turn at the instant at which it was issued. */
const atIssue = () => 0;
const id = expect.stringMatching(/^[0-9a-f-]{36}$/) as string;

it("a call leaves what it did, with the order and the time of its turn", async () => {
  const operations = privateOperations(atIssue);
  // Issued first, but applied only after what another task called meanwhile.
  const ab = claim("0/0/0", start + 5, "a", "b", "a");
  const again = claim("0/1", start, "a");
  await operations.apply(ab);
  await expect(operations.apply(again)).resolves.toEqual({ claimed: [] });
  await operations.apply(release("0/2", start + 9, "b", "c"));
  const first = operations.receiptOf("0/0/0");
  expect(first).toEqual({
    ...{
      at: start + 5,
      order: 0,
      input: digestOf(ab.input),
      outcome: { status: "succeeded", digest: digestOf({ claimed: ["a", "b"] }) },
    },
    acquired: [
      { key: "a", id, expiresAt: start + 60_005, position: 0 },
      { key: "b", id, expiresAt: start + 60_005, position: 1 },
    ],
  });
  expect(operations.receiptOf("0/1")).toEqual({
    ...{
      at: start + 5,
      order: 1,
      input: digestOf(again.input),
      outcome: { status: "succeeded", digest: digestOf({ claimed: [] }) },
    },
    acquired: [],
  });
  const released = [{ key: "b", id: first?.acquired?.[1]?.id }];
  expect(operations.receiptOf("0/2")).toMatchObject({ order: 2, released });
});

it("calls that overlap are applied in the order in which they were made", async () => {
  const operations = privateOperations(atIssue);
  const calls = [
    claim("0/0", start, "a"),
    release("0/1", start + 1, "a"),
    claim("0/2", start + 2, "a"),
    claim("0/3", start + 60_001, "a"),
  ];
  const claimed = { claimed: ["a"] };
  await expect(Promise.all(calls.map(call => operations.apply(call)))).resolves.toEqual([
    claimed,
    {},
    claimed,
    { claimed: [] },
  ]);
  const [first, freed] = ["0/0", "0/1"].map(path => operations.receiptOf(path));
  expect(freed?.released).toEqual([{ key: "a", id: first?.acquired?.[0]?.id }]);
});

it("a run that lost a lease changes nothing more and still reads, whatever it catches", async () => {
  const operations = privateOperations(atIssue);
  const expiry = start + 60_000;
  await operations.apply(claim("0/0", start, "work", "spare"));
  await operations.apply(release("0/1", start + 1, "spare"));
  await operations.apply(kv("set", "0/2", expiry - 1, { key: "kept", value: 1 }));
  const changes = [
    kv("set", "0/3", expiry, { key: "late", value: 1 }),
    kv("delete", "0/4", expiry, { key: "kept" }),
    claim("0/5", expiry, "work"),
    release("0/6", expiry, "work"),
    claim("0/7", expiry + 1, "spare"),
  ];
  for (const [index, change] of changes.entries()) {
    await expect(operations.apply(change)).rejects.toMatchObject({ code: "lease_lost" });
    const outcome = { status: "failed", error: "lease_lost" };
    const receipt = { at: change.at, order: 3 + index, input: digestOf(change.input), outcome };
    expect(operations.receiptOf(change.path)).toEqual(receipt);
  }
  const entries = [{ key: "kept", value: 1 }];
  await expect(operations.apply(kv("list", "0/8", expiry + 1, {}))).resolves.toEqual({ entries });
  await expect(operations.apply(kv("get", "0/9", expiry + 1, { key: "late" }))).resolves.toEqual({ found: false });
});

it("a lease that was released in time is not lost, and its key can be won again as another", async () => {
  const operations = privateOperations(atIssue);
  await operations.apply(claim("0/0", start, "work"));
  await operations.apply(release("0/1", start + 1, "work"));
  await expect(operations.apply(claim("0/2", start + 2, "work"))).resolves.toEqual({ claimed: ["work"] });
  const [first, second] = ["0/0", "0/2"].map(path => operations.receiptOf(path)?.acquired?.[0]?.id);
  expect(second).not.toBe(first);
  // The first would have expired by now.
  await expect(operations.apply(kv("set", "0/3", start + 60_001, { key: "one", value: 1 }))).resolves.toEqual({});
  await expect(operations.apply(claim("0/4", start + 60_002, "work"))).rejects.toMatchObject({ code: "lease_lost" });
});

it("a claim that waited for its turn holds for its whole time from then on", async () => {
  let now = start + 100_000;
  const operations = privateOperations(() => now);
  // Issued beside a call that took all that time.
  await operations.apply(claim("0/1", start, "work"));
  const acquired = [{ key: "work", id, expiresAt: start + 160_000, position: 0 }];
  expect(operations.receiptOf("0/1")).toMatchObject({ at: start + 100_000, acquired });
  now = start + 159_999;
  await expect(operations.apply(kv("set", "0/2", now, { key: "one", value: 1 }))).resolves.toEqual({});
});

it("a write that was issued before a lease expired and has its turn after that is refused", async () => {
  let now = start;
  const operations = privateOperations(() => now);
  await operations.apply(claim("0/0", start, "work"));
  now = start + 60_000;
  const late = kv("set", "0/1", start + 1, { key: "one", value: 1 });
  await expect(operations.apply(late)).rejects.toMatchObject({ code: "lease_lost" });
});

it("a call that is stopped while it waits for its turn is not applied, and does not count", async () => {
  const operations = privateOperations(atIssue);
  let isStopped = false;
  const refuse = () => {
    if (isStopped) {
      throw new Error("stopped");
    }
  };
  const first = operations.apply(claim("0/0", start, "a"), refuse);
  const waiting = operations.apply(claim("0/1", start + 60_000, "b"), refuse);
  void first.then(() => {
    isStopped = true;
  });
  await expect(waiting).rejects.toThrow("stopped");
  expect(operations.receiptOf("0/1")).toBeUndefined();
  // Neither is there any time gone, by which the first lease would be lost.
  await expect(operations.apply(claim("0/2", start + 1, "b"), () => undefined)).resolves.toEqual({ claimed: ["b"] });
  expect(operations.receiptOf("0/2")).toMatchObject({ order: 1 });
});

it("a call that the tool rejects was applied all the same, and is not told apart from it to its task", async () => {
  const operations = privateOperations(atIssue);
  await expect(operations.apply(claim("0/0", start, "\0"))).rejects.toThrow(ToolError);
  expect(operations.receiptOf("0/0")).toMatchObject({
    at: start,
    order: 0,
    outcome: { status: "failed", error: "tool" },
  });
});

it("what is stored of a call has to be what was applied for it, and is asked for once", async () => {
  const operations = privateOperations(atIssue);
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
