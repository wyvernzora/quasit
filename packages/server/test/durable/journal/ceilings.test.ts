import { expect, it } from "vitest";

import type { Json, JsonObject } from "@quasit/core";

import { encodeJson } from "../../../src/durable/encode-json.js";
import { frameVersion, openFrame, sealFrame } from "../../../src/durable/frames/seal.js";
import { ceilingsFor, maxNameBytes } from "../../../src/durable/journal/ceilings.js";
import { privateOperations } from "../../../src/durable/private/operations.js";
import { stepNames } from "../../../src/durable/step-name.js";
import { fakeRing } from "../../support/durable/fake-ring.js";
import { refusal, refused } from "../../support/durable/refused.js";

const at = 1767225600000;
// Large enough that the room meant for the rest hides no part of what a value takes.
const maxBytes = 700_001;
const ceilings = ceilingsFor(maxBytes);
const sealing = { keys: fakeRing, lineage: "run-1", maxBytes: ceilings.frame };
const nameOf = stepNames({ keys: fakeRing, keyId: "fake-new", lineage: "run-1", maxBytes: ceilings.subject });

/** What core counts for a value, which is the text that `JSON.stringify` writes. */
const counted = (value: Json) => Buffer.byteLength(JSON.stringify(value));

/** The value with a text beside it that makes core count exactly `maxBytes`. */
function filled(value: Json): JsonObject {
  const pad = "x".repeat(maxBytes - counted({ value, pad: "" }));
  return { value, pad };
}

function nested(depth: number) {
  let value: Json = [];
  for (let index = 1; index < depth; index += 1) {
    value = [value];
  }
  return value;
}

const room = maxBytes - counted({ value: "", pad: "" });
/** The deepest nesting for which there is room once a value is in a frame's body. */
const deepest = 998;
const zeros = filled(new Array<number>(Math.floor(room / 2) - 1).fill(-0));
const worst: [string, JsonObject][] = [
  ["characters that each take six bytes", filled("\u0000".repeat(Math.floor(room / 6)))],
  ["lone surrogates", filled("\ud800".repeat(Math.floor(room / 6)))],
  ["negative zeros", zeros],
  ["the deepest nesting", filled(nested(deepest - 1))],
];
const mostBytes = Number.MAX_SAFE_INTEGER;
const longest = { message: "\u0000".repeat(1024), errorText: "\ud800".repeat(1024) };

it.each(worst)("a value of exactly the limit is recorded: %s", async (_, value) => {
  expect(counted(value)).toBe(maxBytes);
  const open = { at, name: "a", driver: "host", input: value };
  await expect(sealFrame({ kind: "open", path: "0/1" }, open, sealing)).resolves.toBeTypeOf("string");
  const subject = { target: "a", input: value, outcome: { status: "succeeded", output: value } } as const;
  expect(() => nameOf({ epoch: 1, protocol: 1, path: "0/1", kind: "close", subject })).not.toThrow();
  const result = { at, status: "succeeded", output: value, chargedBytes: maxBytes } as const;
  const head = { kind: "result", path: "0/1" } as const;
  expect(await openFrame(await sealFrame(head, result, sealing), head, sealing)).toEqual(result);
});

it("a record has room for half as much again as its values, with 65,536 bytes beside them", () => {
  expect(ceilingsFor(0)).toEqual({ frame: 65_536, subject: 65_536 });
  expect(ceilingsFor(700_001)).toEqual({ frame: 1_050_002 + 65_536, subject: 2 * 1_050_002 + 65_536 });
});

it("the largest claim is recorded with all that it won, in a run that may have no more bytes than it takes", async () => {
  const keyOf = (index: number) => String(index).padStart(4, "0").padEnd(512, "\u0001");
  const entries = Array.from({ length: 1000 }, (_, index) => ({ key: keyOf(index) }));
  const operations = privateOperations(() => 0);
  const input = { entries, ttlSeconds: 604_800 };
  const at = Number.MAX_SAFE_INTEGER - 604_800_000;
  const output = await operations.apply({ tool: "lease/claim", path: "0/1", at, input });
  const operation = operations.receiptOf("0/1");
  expect(operation?.acquired).toHaveLength(1000);
  const head = { kind: "result", path: "0/1" } as const;
  const own = { ...sealing, maxBytes: ceilingsFor(counted(input) + counted(output)).frame };
  const body = {
    at,
    status: "succeeded",
    output,
    chargedBytes: counted(output),
    ...(operation && { operation }),
  } as const;
  expect(await openFrame(await sealFrame(head, body, own), head, own)).toEqual(body);
  // What its keys take of the receipt is in the values, so that the rest of it alone needs the room.
  const withoutKeys = operation?.acquired?.map(win => ({ ...win, key: "" }));
  expect(counted({ ...operation, acquired: withoutKeys ?? [] } as unknown as Json)).toBeLessThan(131_072);
});

it("the longest failure is recorded, also in a run that may have no bytes", async () => {
  const none = ceilingsFor(0);
  const failure = { status: "failed", error: "tool", ...longest } as const;
  const head = { kind: "result", path: "0/1" } as const;
  await expect(
    sealFrame(head, { at, ...failure, chargedBytes: mostBytes }, { ...sealing, maxBytes: none.frame }),
  ).resolves.toBeTypeOf("string");
  const refusalOfCall = { error: "limit", message: longest.message, chargedBytes: mostBytes } as const;
  const subject = {
    target: "a".repeat(20_000),
    revision: "b".repeat(20_000),
    refusal: refusalOfCall,
    outcome: failure,
  };
  const naming = { keys: fakeRing, keyId: "fake-new", lineage: "run-1", maxBytes: none.subject };
  expect(stepNames(naming)({ epoch: 1, protocol: 1, path: "0/1", kind: "close", subject })).toContain("close");
});

it("the longest names are recorded beside the longest failures, also in a run that may have no bytes", async () => {
  const path = "0/1";
  const none = ceilingsFor(0);
  const name = "\u0000".repeat(8000);
  const driver = "b".repeat(1000);
  const revision = "c".repeat(maxNameBytes - 49_000 - path.length);
  const open = {
    at,
    name,
    driver,
    revision,
    readOnly: true,
    mode: "refused",
    unlisted: true,
    timeRefusal: true,
  } as const;
  const head = { kind: "open", path } as const;
  await expect(sealFrame(head, open, { ...sealing, maxBytes: none.frame })).resolves.toBeTypeOf("string");
  const failure = { error: "unavailable", message: longest.message } as const;
  const subject = {
    // The longest that a binding can have.
    alias: "a".repeat(64),
    target: name,
    revision: driver + revision,
    mode: "refused",
    pinConflict: true,
    refusal: { ...failure, chargedBytes: mostBytes },
  } as const;
  const naming = stepNames({ keys: fakeRing, keyId: "fake-new", lineage: "run-1", maxBytes: none.subject });
  const outcome = { status: "cancelled", ...failure } as const;
  expect(naming({ epoch: 1, protocol: 1, path, kind: "close", subject: { ...subject, outcome } })).toContain("close");
});

it("a frame of one byte more than its ceiling is refused", async () => {
  const head = { kind: "open", path: "0/1" } as const;
  const named = (name: string) => ({ at, name, driver: "host", input: zeros });
  const taken = Buffer.byteLength(encodeJson({ ...head, version: frameVersion, body: named("") }, Infinity));
  const left = ceilings.frame - taken;
  await expect(sealFrame(head, named("n".repeat(left)), sealing)).resolves.toBeTypeOf("string");
  expect((await refusal(sealFrame(head, named("n".repeat(left + 1)), sealing))).code).toBe("record_too_large");
  // The value took all of the room that is meant for it.
  expect(left).toBeLessThan(65_536);
});

it("a value nested one level deeper than there is room for is refused", async () => {
  const body = { at, status: "succeeded", output: filled(nested(deepest)), chargedBytes: maxBytes } as const;
  const thrown = await refusal(sealFrame({ kind: "result", path: "0/1" }, body, sealing));
  expect(thrown.message).toBe("record_invalid: nested too deeply");
  const subject = { target: "a", outcome: { status: "succeeded", output: body.output } } as const;
  const named = () => nameOf({ epoch: 1, protocol: 1, path: "0/1", kind: "close", subject });
  expect(refused(named).message).toBe("record_invalid: nested too deeply");
});
