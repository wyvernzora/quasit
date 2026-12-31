import { expect, it } from "vitest";

import type { JsonObject, QuasitError } from "@quasit/core";

import type { FrameBodies, OperationReceipt } from "../../../dist/durable/frames/kinds.js";
import type { OpenedStep } from "../../../dist/durable/interruption/scan.js";
import { digestOf } from "../../../dist/durable/private/operations.js";
import { operationReader } from "../../../dist/durable/private/receipts.js";
import { type NamedStep, stepTags } from "../../../dist/durable/step-name.js";
import { thrownBy } from "../../support/durable/refused.js";

const at = 1_767_225_600_000;
const step = (tag: NamedStep["tag"], path: string, digest = "a"): NamedStep => ({
  epoch: 4,
  protocol: 4,
  path,
  tag,
  digest,
});

type Open = Partial<FrameBodies["open"]>;
const input = { namespace: "notes", key: "one" };
const opened = (position: number, body: Open = {}, path = "0/0"): OpenedStep => ({
  position,
  step: step(stepTags.leafOpen, path, path),
  body: { at, name: "kv/get", driver: "host", mode: "live", input, ...body },
});

const output = { found: false };
const named = { at, order: 0, input: digestOf(input) };
const receipt: OperationReceipt = { ...named, outcome: { status: "succeeded", digest: digestOf(output) } };
const succeededWith = (output: JsonObject, more: Partial<OperationReceipt> = {}): OperationReceipt => ({
  ...{ ...named, outcome: { status: "succeeded", digest: digestOf(output) } },
  ...more,
});
const rejectedWith = (error: QuasitError["code"], of: JsonObject = input): OperationReceipt => ({
  ...{ ...named, input: digestOf(of), outcome: { status: "failed", error } },
});
const rejected = rejectedWith("tool");
const succeeded = (operation?: OperationReceipt, told: JsonObject = output): FrameBodies["result"] => ({
  ...{ at, status: "succeeded", output: told, chargedBytes: 15 },
  ...(operation && { operation }),
});
const failed = (operation?: OperationReceipt, error: QuasitError["code"] = "timeout"): FrameBodies["result"] => ({
  ...{ at, status: "failed", error, message: "Failed", chargedBytes: 0 },
  ...(operation && { operation }),
});
const ended = (position: number, body: OpenedStep["body"], path = "0/0"): OpenedStep => ({
  position,
  step: step(stepTags.leafResult, path, path),
  body,
});

/** What the last of the steps shows. */
const read = (...steps: OpenedStep[]) => steps.map(operationReader().read).at(-1);

const call = { path: "0/0", at, tool: "kv/get", input };

it("an operation has the tool, the input and the instant of its own open", () => {
  expect(read(opened(3), ended(4, succeeded(receipt)))).toEqual({ call, receipt });
});

it.each([
  ["succeeded", receipt],
  ["was rejected", rejected],
])("a call that failed is known to have been applied when its operation %s", (_, operation) => {
  expect(read(opened(3), ended(4, failed(operation)))).toEqual({ call, receipt: operation });
});

it.each<[string, OpenedStep[]]>([
  ["that failed without a receipt", [opened(3), ended(4, failed())]],
  ["that the plan answered", [opened(3, { mode: "mocked" }), ended(4, succeeded())]],
  ["of a tool without a private state", [opened(3, { name: "a/one" }), ended(4, succeeded())]],
  ["of a run that is no test", [{ ...opened(3), body: { at, name: "kv/get", driver: "host" } }, ended(4, succeeded())]],
  ["that has no result yet", [opened(3)]],
])("a call %s shows no operation", (_, steps) => {
  expect(read(...steps)).toBeUndefined();
});

it("a claim that won nothing says so, and one that does not say what it won is refused", () => {
  const input = { entries: [], ttlSeconds: 1 };
  const claim = opened(3, { name: "lease/claim", input });
  const nothing = succeededWith({ claimed: [] }, { input: digestOf(input), acquired: [] });
  expect(read(claim, ended(4, succeeded(nothing, { claimed: [] })))?.receipt).toEqual(nothing);
  expect(thrownBy(() => read(claim, ended(4, succeeded({ ...receipt, input: digestOf(input) }))))).toMatchObject({
    code: "record_invalid",
  });
});

it.each<[string, Open, FrameBodies["result"]]>([
  ["the receipt of another input", { name: "kv/set" }, succeeded(succeededWith({}, { input: digestOf({}) }), {})],
  ["a success without a receipt", {}, succeeded()],
  ["a lost lease without a receipt", {}, failed(undefined, "lease_lost")],
  ["the receipt of a turn before its open", {}, succeeded({ ...receipt, at: at - 1 })],
  ["the receipt of an answered call", { mode: "pinned" }, succeeded(receipt)],
  ["the receipt of a refused call", { mode: "refused" }, failed(receipt)],
  ["the receipt of another tool", { name: "a/one" }, succeeded(receipt)],
  ["another output than was applied", {}, succeeded(receipt, { found: true })],
  ["the success of a rejected operation", {}, succeeded(rejected)],
  ["the wins of a read", {}, succeeded({ ...receipt, acquired: [] })],
  ["the releases of a claim", { name: "lease/claim" }, succeeded({ ...receipt, acquired: [], released: [] })],
  ["the wins of a claim that was rejected", { name: "lease/claim" }, failed({ ...rejected, acquired: [] })],
  ["no releases of a release", { name: "lease/release" }, succeeded(receipt)],
])("%s is refused", (_, open, result) => {
  const refusal = thrownBy(() => read(opened(3, open), ended(4, result)));
  expect(refusal).toMatchObject({ message: expect.stringMatching(/^record_invalid: a /) as string });
});

const entries = [{ key: "other" }, { key: "work", value: { n: 1 } }, { key: "work" }];
const asked = { claim: { entries, ttlSeconds: 60 }, release: { keys: ["work"] } };
const claiming: Open = { name: "lease/claim", input: asked.claim };
const releasing: Open = { name: "lease/release", input: asked.release };
const win = { key: "work", id: "00000000-0000-4000-8000-000000000000", position: 1, expiresAt: at + 60_000 };
const claimed = { claimed: [{ n: 1 }] };
const winning = (made: Partial<typeof win> = {}) =>
  succeededWith(claimed, { input: digestOf(asked.claim), acquired: [{ ...win, ...made }] });
const releases = (key: string) =>
  succeededWith({}, { input: digestOf(asked.release), released: [{ key, id: win.id }] });
const isLost = rejectedWith("lease_lost", asked.claim);
const isRejected = rejectedWith("tool", asked.claim);

it.each<[string, Open, FrameBodies["result"]]>([
  ["a claim with what it won", claiming, succeeded(winning(), claimed)],
  ["a claim whose answer came too late", claiming, failed(winning())],
  ["a release", releasing, succeeded(releases("work"), {})],
  ["a claim that was refused for a lost lease", claiming, failed(isLost, "lease_lost")],
  ["a claim that ran out of time as it was refused", claiming, failed(isLost)],
  ["a call that the tool rejected", claiming, failed(isRejected, "tool")],
  ["a call that failed in the server", claiming, failed(rejectedWith("internal", asked.claim), "tool")],
])("the receipt of %s is of its call", (_, open, result) => {
  expect(read(opened(3, open), ended(4, result))?.receipt).toEqual(result.operation);
});

it.each<[string, Open, FrameBodies["result"]]>([
  ["a win of a key that the claim does not name", claiming, succeeded(winning({ key: "none" }), claimed)],
  ["a win at the place of another key", claiming, succeeded(winning({ position: 0 }), claimed)],
  ["a win at the place where its key is repeated", claiming, succeeded(winning({ position: 2 }), claimed)],
  ["a win at a place that the claim does not have", claiming, succeeded(winning({ position: 3 }), claimed)],
  ["a win with another expiry", claiming, succeeded(winning({ expiresAt: at + 60_001 }), claimed)],
  ["no win beside an answer with one", claiming, succeeded({ ...winning(), acquired: [] }, claimed)],
  ["a digest that is not of its wins, though the call failed", claiming, failed({ ...winning(), acquired: [] })],
  [
    "a digest that no change has, though the call failed",
    releasing,
    failed({ ...releases("work"), outcome: receipt.outcome }),
  ],
  ["a release of a key that was not asked for", releasing, succeeded(releases("other"), {})],
  ["a rejection, though the call lost a lease", claiming, failed(isRejected, "lease_lost")],
  ["a lost lease, though the tool rejected the call", claiming, failed(isLost, "tool")],
  ["a success, though the tool rejected the call", claiming, failed(winning(), "tool")],
])("a receipt with %s is refused", (_, open, result) => {
  expect(thrownBy(() => read(opened(3, open), ended(4, result)))).toMatchObject({ code: "record_invalid" });
});

/** Claims that were issued at once, each of which had its turn at the time and with the order that are told of it. */
const claims = (...told: [turnAt: number, order: number][]) =>
  told.flatMap(([turnAt, order], index) => {
    const path = `0/${String(index)}`;
    const operation = { ...winning({ expiresAt: turnAt + 60_000 }), at: turnAt, order };
    return [opened(2 * index + 1, claiming, path), ended(2 * index + 2, succeeded(operation, claimed), path)];
  });

it("a turn that is earlier than the one before it is refused, wherever the steps of that are", () => {
  const late = at + 5;
  expect(read(...claims([late, 1], [at, 0]))).toBeDefined();
  expect(() => read(...claims([at, 1], [late, 0]))).toThrow("record_invalid");
  expect(() => read(...claims([late, 0], [at, 1]))).toThrow("record_invalid");
  expect(() => read(...claims([at, 0], [late, 0]))).toThrow("record_invalid");
});

it.each<[string, OpenedStep[]]>([
  ["of a sibling", [opened(3), ended(4, succeeded(receipt), "0/1")]],
  ["with another call between", [opened(3), opened(4, {}, "0/1"), ended(5, succeeded(receipt))]],
  ["after a missing step", [opened(3), ended(5, succeeded(receipt))]],
  ["without an open", [ended(4, succeeded(receipt))]],
])("a result %s is no pair with the open before it", (_, steps) => {
  expect(() => read(...steps)).toThrow("do not pair a call with its result");
});

it("the digest of an output tells the order of its members and the sign of a zero", () => {
  const outputs = [
    { a: 0, b: 1 },
    { b: 1, a: 0 },
    { a: -0, b: 1 },
    { a: "0", b: 1 },
  ];
  expect(new Set(outputs.map(digestOf)).size).toBe(4);
  expect(digestOf({ a: 0, b: 1 })).toBe(digestOf({ a: 0, b: 1 }));
});
