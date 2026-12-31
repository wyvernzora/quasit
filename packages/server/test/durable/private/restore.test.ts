import { expect, it } from "vitest";

import { type JsonObject, ReplayError } from "@quasit/core";

import type { FrameBodies, OperationReceipt } from "../../../dist/durable/frames/kinds.js";
import { sealFrame } from "../../../dist/durable/frames/seal.js";
import { stepNameForm } from "../../../dist/durable/journal/open.js";
import type { SavedOperation } from "../../../dist/durable/journal/saved-steps.js";
import { type PrivateOperations, privateOperations } from "../../../dist/durable/private/operations.js";
import { restoredOperations } from "../../../dist/durable/private/restore.js";
import { stepNames } from "../../../dist/durable/step-name.js";
import { builtRing } from "../../support/durable/built-ring.js";

/** Given with each call. The clock of the process is left alone, since the library that other files run goes by it. */
const start = Date.UTC(2030, 0, 1);
const seconds = (count: number) => start + count * 1000;

const sealing = { keys: builtRing, lineage: "run-1", maxBytes: 100_000 };
const nameOf = stepNames({ ...sealing, keyId: "fake" });

interface Call {
  readonly tool: string;
  readonly input: JsonObject;
  readonly at: number;
}
const claim = (at: number, input: JsonObject): Call => ({
  tool: "lease/claim",
  at,
  input: { ttlSeconds: 60, ...input },
});
const entries = (...keys: string[]) => keys.map(key => ({ key }));
const release = (at: number, ...keys: string[]): Call => ({ tool: "lease/release", at, input: { keys } });
const kv = (name: string, at: number, input: JsonObject): Call => ({
  ...{ tool: `kv/${name}`, at },
  input: { namespace: "notes", ...input },
});
const set = (at: number, key: string, more: JsonObject = {}) => kv("set", at, { key, value: `the ${key}`, ...more });

/** What a call is recorded with: its open, and its result as `ended` makes it of what the call did. */
interface Recorded {
  readonly path: string;
  readonly call: Call;
  readonly result: FrameBodies["result"];
}

/** Make the calls in this order. Each has the number of its place among them as its path unless it is told. */
async function recorded(
  operations: PrivateOperations,
  calls: readonly Call[],
  paths = calls.map((_, n) => `0/${String(n)}`),
) {
  const steps: Recorded[] = [];
  for (const [index, call] of calls.entries()) {
    const path = paths[index] ?? "";
    const output = await operations.apply({ ...call, path });
    const operation = operations.receiptOf(path);
    const result = { at: call.at, status: "succeeded" as const, output, chargedBytes: 0 };
    steps.push({ path, call, result: { ...result, ...(operation && { operation }) } });
  }
  return steps;
}

/** The steps as a run saved them after its discovery. */
async function* saved(steps: readonly Recorded[]): AsyncGenerator<SavedOperation> {
  yield { position: 0, name: stepNameForm.discovery, sealed: "" };
  let position = 0;
  for (const { path, call, result } of steps) {
    const { tool: name, input, at } = call;
    const { epoch, protocol } = stepNameForm;
    const place = { epoch, protocol, path, subject: { target: name, leaf: true, mode: "live", input } } as const;
    const open = { position: ++position, name: nameOf({ ...place, kind: "open" }) };
    const opening = { at, name, driver: "host", mode: "live", input } as const;
    yield { ...open, sealed: await sealFrame({ kind: "open", path, operation: open }, opening, sealing) };
    const end = { position: ++position, name: nameOf({ ...place, kind: "result" }) };
    yield { ...end, sealed: await sealFrame({ kind: "result", path, operation: end }, result, sealing) };
  }
}

const restored = (steps: readonly Recorded[]) => restoredOperations(saved(steps), sealing);

it("a restored state has the entries that its run left and the leases that it held, until each expires", async () => {
  const steps = await recorded(privateOperations(), [
    set(start, "x:b", { ttlSeconds: 100 }),
    set(start, "x:c"),
    set(seconds(1), "x:a", { value: { list: [2, 1], none: null } }),
    set(seconds(1), "y"),
    claim(seconds(2), { entries: entries("one") }),
    release(seconds(4), "one"),
    kv("delete", seconds(4), { key: "x:c" }),
    claim(seconds(50), { entries: entries("five", "one") }),
  ]);
  const held = steps.at(-1)?.result.operation?.acquired;
  expect(held).toMatchObject(["five", "one"].map(key => ({ key, expiresAt: seconds(110) })));
  const a = { key: "x:a", value: { list: [2, 1], none: null } };
  const next = await recorded(await restored(steps), [
    kv("list", seconds(100) - 1, { prefix: "x:" }),
    kv("list", seconds(100), { prefix: "x:" }),
    release(seconds(101), "one"),
    claim(seconds(110) - 1, { entries: entries("five") }),
    claim(seconds(110), { entries: entries("five") }),
  ]);
  expect(next.map(({ result }) => (result as { output: JsonObject }).output)).toStrictEqual([
    { entries: [a, { key: "x:b", value: "the x:b" }] },
    { entries: [a] },
    ...[{}, { claimed: [] }, { claimed: ["five"] }],
  ]);
  expect(next[2]?.result.operation?.released).toEqual([{ key: "one", id: held?.[1]?.id }]);
});

it("operations are applied in the order in which they were, which is not that of their steps", async () => {
  // The second call was issued before the first, which a task made while the other waited for its turn.
  const calls = [claim(seconds(5), { entries: entries("one") }), claim(start, { entries: entries("one", "two") })];
  const [inner, waited] = (await recorded(privateOperations(), calls, ["0/0/0", "0/1"])) as [Recorded, Recorded];
  const operations = await restored([waited, inner]);
  const [next] = await recorded(operations, [claim(seconds(60), { entries: entries("one", "two") })], ["0/2"]);
  expect(next?.result).toMatchObject({ output: { claimed: ["two"] }, operation: { order: 2 } });
});

it("an operation whose call failed after it was applied is applied all the same", async () => {
  const [step] = (await recorded(privateOperations(), [set(start, "x:a")])) as [Recorded];
  const { operation } = step.result;
  const failure = { status: "failed", error: "timeout", message: "Invocation timed out", chargedBytes: 0 } as const;
  const operations = await restored([{ ...step, result: { at: start, ...failure, ...(operation && { operation }) } }]);
  await expect(operations.apply({ ...kv("get", start, { key: "x:a" }), path: "0/1" })).resolves.toEqual({
    ...{ found: true, value: "the x:a" },
  });
});

it("a call that the tool rejected is rejected again and changes nothing", async () => {
  const control = privateOperations();
  const call = claim(start, { entries: entries("one", "\0") });
  await expect(control.apply({ ...call, path: "0/0" })).rejects.toThrow("not valid text");
  const operation = control.receiptOf("0/0");
  const failure = { status: "failed", error: "tool", message: "Tool failed", chargedBytes: 0 } as const;
  const operations = await restored([
    { path: "0/0", call, result: { at: start, ...failure, ...(operation && { operation }) } },
  ]);
  const [next] = await recorded(operations, [claim(start, { entries: entries("one") })], ["0/1"]);
  expect(next?.result).toMatchObject({ output: { claimed: ["one"] }, operation: { order: 1 } });
});

type Change = (receipt: OperationReceipt) => OperationReceipt;
const saying =
  (made: Partial<OperationReceipt>): Change =>
  receipt => ({ ...receipt, ...made });
/** Of the first lease that it names. */
const naming =
  (made: object): Change =>
  ({ acquired, released, ...receipt }) => ({
    ...receipt,
    ...(acquired && { acquired: acquired.map((win, index) => (index === 0 ? { ...win, ...made } : win)) }),
    ...(released && { released: released.map((win, index) => (index === 0 ? { ...win, ...made } : win)) }),
  });
const otherId = { id: "00000000-0000-4000-8000-000000000000" };

it.each<[string, Readonly<Record<string, Change>>]>([
  ["another expiry", { "0/0": naming({ expiresAt: seconds(61) }) }],
  ["another position", { "0/0": naming({ position: 1 }) }],
  ["another key", { "0/0": naming({ key: "two" }) }],
  ["another ID, which its release does not have", { "0/0": naming(otherId) }],
  ["no win where there was one", { "0/0": saying({ acquired: [] }) }],
  ["the release of an earlier win", { "0/3": naming(otherId) }],
  ["the release of nothing", { "0/3": saying({ released: [] }) }],
  ["an order that it repeats", { "0/1": saying({ order: 0 }) }],
  ["an order after one that is missing", { "0/3": saying({ order: 4 }) }],
  ["the order of its sibling", { "0/0": saying({ order: 1 }), "0/1": saying({ order: 0 }) }],
])("a receipt that says %s is refused", async (_, changes) => {
  const calls = [
    claim(start, { entries: entries("one") }),
    release(seconds(1), "one"),
    claim(seconds(2), { entries: entries("one") }),
    release(seconds(3), "one"),
  ];
  const steps = await recorded(privateOperations(), calls);
  await expect(restored(steps)).resolves.toBeDefined();
  const forged = steps.map(({ path, call, result: { operation, ...result } }) => ({
    ...{ path, call },
    result: { ...result, ...(operation && { operation: changes[path]?.(operation) ?? operation }) },
  }));
  const refused = restored(forged);
  await expect(refused).rejects.toThrow(ReplayError);
  await expect(refused).rejects.toThrow(
    /^What is recorded of a private operation is not what it does: result of 0\/\d$/,
  );
});

it("a recorded operation whose steps are missing is not passed over", async () => {
  const steps = await recorded(privateOperations(), [set(start, "x:a"), set(start, "x:b"), set(start, "x:c")]);
  await expect(restored(steps.toSpliced(1, 1))).rejects.toThrow("result of 0/2");
});

it("steps of siblings that were swapped do not open", async () => {
  const siblings = await recorded(privateOperations(), [set(start, "x:a"), set(start, "x:b")]);
  const steps: SavedOperation[] = [];
  for await (const step of saved(siblings)) {
    steps.push(step);
  }
  const sealedAt = (position: number) => steps[position]?.sealed ?? "";
  async function* swapped() {
    for (const step of steps) {
      const others: Record<number, number> = { 2: 4, 4: 2 };
      yield await Promise.resolve({ ...step, sealed: sealedAt(others[step.position] ?? step.position) });
    }
  }
  await expect(restoredOperations(swapped(), sealing)).rejects.toThrow("record_unreadable");
});
