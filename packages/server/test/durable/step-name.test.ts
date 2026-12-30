import { expect, it } from "vitest";

import type { Json } from "@quasit/core";

import { sealingKeyId, sealRecord } from "../../src/durable/sealed-record.js";
import { type Step, stepNames, type StepSubject } from "../../src/durable/step-name.js";
import { fakeRing, olderRing } from "../support/durable/fake-ring.js";
import { refused } from "../support/durable/refused.js";

const naming = { keys: fakeRing, keyId: "fake-old", lineage: "run-1", maxBytes: 10_000 };
const subject = { target: "sentinel/get", revision: "sentinel-r1", mode: "live", input: { a: 1, b: 2 } } as const;
const step: Step = { epoch: 1, protocol: 2, path: "0/3", kind: "result", subject };

const name = (changed: Partial<Step> = {}) => stepNames(naming)({ ...step, ...changed });
const about = (changed: Partial<StepSubject>) => name({ subject: { ...subject, ...changed } });

it("a step has one name, which shows where it is and nothing of what it is about", () => {
  expect(name()).toMatch(/^1:2:0\/3:result:[\w-]{43}$/);
  expect(name({ subject: structuredClone(subject) })).toBe(name());
  expect(name()).not.toContain("sentinel");
});

it("the name differs with every part of the step", () => {
  const { target, input } = subject;
  const names = [
    name(),
    name({ epoch: 2 }),
    name({ protocol: 3 }),
    name({ path: "0/4" }),
    name({ kind: "open" }),
    about({ target: "sentinel/set" }),
    about({ alias: "one" }),
    about({ alias: "two" }),
    about({ pinConflict: true }),
    about({ revision: "sentinel-r2" }),
    about({ mode: "pinned" }),
    about({ input: { a: 1, b: 3 } }),
    about({ input: { b: 2, a: 1 } }),
    about({ input: { a: 1, b: "2" } }),
    about({ input: { a: 1, b: null } }),
    about({ input: { a: 1 } }),
    about({ input: null }),
    name({ subject: { target, input } }),
    name({ subject: { target, input: null } }),
    name({ subject: { target, input: false } }),
    name({ subject: { target, input: 0 } }),
    name({ subject: { target, input: "" } }),
    name({ subject: { target } }),
    name({ subject: { target, refusal: { error: "limit", message: "sentinel", chargedBytes: 1 } } }),
    name({ subject: { target, refusal: { error: "limit", message: "sentinel", chargedBytes: 2 } } }),
    name({ subject: { target, refusal: { error: "limit", message: "sentinel-2", chargedBytes: 1 } } }),
    name({ subject: { target, refusal: { error: "tool", message: "sentinel", chargedBytes: 1 } } }),
    about({ outcome: { status: "succeeded", output: { a: 1 } } }),
    about({ outcome: { status: "succeeded", output: { a: 2 } } }),
    about({ outcome: { status: "failed", error: "tool", message: "sentinel" } }),
    about({ outcome: { status: "cancelled", error: "tool", message: "sentinel" } }),
    about({ outcome: { status: "failed", error: "tool", message: "sentinel", errorText: "" } }),
    // The revision in the target's place.
    name({ subject: { target: "sentinel-r1", input } }),
  ];
  expect(new Set(names).size).toBe(names.length);
});

it("the name differs with the sign of a zero", () => {
  expect(about({ input: { a: 0 } })).not.toBe(about({ input: { a: -0 } }));
  const ended = (zero: number) => about({ outcome: { status: "succeeded", output: { a: [zero] } } });
  expect(ended(0)).not.toBe(ended(-0));
});

it("a subject's digest is the same wherever the step is", () => {
  const digest = (of: string) => of.split(":").at(-1);
  expect(digest(name({ path: "0", kind: "open" }))).toBe(digest(name()));
});

it("a replay after a new key became current gives the same names", async () => {
  const place = { lineage: "run-1", path: "0", kind: "envelope", version: 1 };
  const envelope = await sealRecord("{}", place, { keys: olderRing, maxBytes: 10 });
  const before = stepNames({ ...naming, keys: olderRing, keyId: sealingKeyId(envelope) })(step);
  const after = stepNames({ ...naming, keys: fakeRing, keyId: sealingKeyId(envelope) })(step);
  expect(after).toBe(before);
});

it("the digest is keyed: another key or lineage gives another", () => {
  expect(stepNames({ ...naming, keyId: "fake-new" })(step)).not.toBe(name());
  expect(stepNames({ ...naming, lineage: "run-2" })(step)).not.toBe(name());
  expect(refused(() => stepNames({ ...naming, keyId: "gone" })).code).toBe("record_key_missing");
});

it.each([
  { path: "0/sentinel" },
  { path: 0 },
  { path: ["0"] },
  { kind: ["result"] },
  { kind: "sentinel" },
  { kind: "toString" },
  { protocol: "sentinel" },
  { protocol: 0 },
  { protocol: 0.5 },
  { epoch: "sentinel" },
  { epoch: 0 },
  { epoch: 1.5 },
])("refuses the place %o, which would show in the name", changed => {
  expect(refused(() => name(changed as never)).message).toBe("record_invalid: not a step's place");
});

it("refuses a deep input whatever ran before", () => {
  const nested = (depth: number) => JSON.parse("[".repeat(depth) + "]".repeat(depth)) as Json;
  // What the engine has compiled by now takes less of the stack, so a limit found by exhausting it would have moved.
  for (let index = 0; index < 5000; index += 1) {
    about({ input: nested(100) });
  }
  expect(refused(() => about({ input: nested(3000) })).message).toBe("record_invalid: nested too deeply");
});

it("refuses a subject that is too large", () => {
  expect(refused(() => about({ input: "x".repeat(10_000) })).code).toBe("record_too_large");
});
