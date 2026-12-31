import { expect, it } from "vitest";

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
const receipt: OperationReceipt = { at, order: 0, outcome: { status: "succeeded", digest: digestOf(output) } };
const rejected: OperationReceipt = { at, order: 0, outcome: { status: "failed", error: "tool" } };
const succeeded = (operation?: OperationReceipt, told: Record<string, boolean> = output): FrameBodies["result"] => ({
  ...{ at, status: "succeeded", output: told, chargedBytes: 15 },
  ...(operation && { operation }),
});
const failed = (operation?: OperationReceipt): FrameBodies["result"] => ({
  ...{ at, status: "failed", error: "timeout", message: "Invocation timed out", chargedBytes: 0 },
  ...(operation && { operation }),
});
const ended = (position: number, body: OpenedStep["body"], path = "0/0"): OpenedStep => ({
  position,
  step: step(stepTags.leafResult, path, path),
  body,
});

/** What the last of the steps shows. */
const read = (...steps: OpenedStep[]) => steps.map(operationReader()).at(-1);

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
  const claim = opened(3, { name: "lease/claim", input: { entries: [], ttlSeconds: 1 } });
  const nothing = { ...receipt, acquired: [] };
  expect(read(claim, ended(4, succeeded(nothing)))?.receipt).toEqual(nothing);
  expect(thrownBy(() => read(claim, ended(4, succeeded(receipt))))).toMatchObject({ code: "record_invalid" });
});

it.each<[string, Open, FrameBodies["result"]]>([
  ["a success without a receipt", {}, succeeded()],
  ["the receipt of another instant", {}, succeeded({ ...receipt, at: at + 1 })],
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
