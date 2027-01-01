import { expect, it } from "vitest";

import type { Json } from "@quasit/core";

import { sealingKeyId, sealRecord } from "../../src/durable/sealed-record.js";
import { decodeStepName, savedStepOf, type Step, stepNames, type StepSubject } from "../../src/durable/step-name.js";
import { fakeRing, olderRing } from "../support/durable/fake-ring.js";
import { refused } from "../support/durable/refused.js";

const naming = { keys: fakeRing, keyId: "fake-old", lineage: "run-1", maxBytes: 10_000 };
const ofTask = { target: "sentinel/get", revision: "sentinel-r1", mode: "live", input: { a: 1, b: 2 } } as const;
const subject = { ...ofTask, leaf: true } as const;
const step: Step = { epoch: 4, protocol: 4, path: "0/3", kind: "result", subject };

const name = (changed: Partial<Step> = {}) => stepNames(naming)({ ...step, ...changed });
const about = (changed: Partial<StepSubject>) => name({ subject: { ...subject, ...changed } });

it("a step has one name, which shows where it is and nothing of what it is about", () => {
  expect(name()).toMatch(/^4:4:0\/3:result:[\w-]{43}$/);
  expect(name({ subject: structuredClone(subject) })).toBe(name());
  expect(name()).not.toContain("sentinel");
});

it("the name differs with every part of the step", () => {
  const { target, input } = subject;
  const names = [
    name(),
    name({ epoch: 5 }),
    name({ protocol: 5 }),
    name({ path: "0/4" }),
    name({ kind: "open" }),
    name({ kind: "open", subject: ofTask }),
    name({ kind: "ask" }),
    name({ kind: "answer" }),
    name({ kind: "enter", subject: ofTask }),
    name({ subject: ofTask }),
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

it("a call that has a result and a task of the same subject open under different names", () => {
  const leaf = name({ kind: "open" });
  const task = name({ kind: "open", subject: ofTask });
  expect(leaf).toMatch(/^4:4:0\/3:call:/);
  expect(task).toMatch(/^4:4:0\/3:open:/);
  const digest = (of: string) => of.split(":").at(-1);
  expect(digest(leaf)).toBe(digest(name()));
  expect(digest(leaf)).not.toBe(digest(task));
});

const longest = `0${"/1".repeat(24_998)}/10`;

it.each([
  ["open", ofTask, "task-open"],
  ["enter", ofTask, "task-enter"],
  ["close", ofTask, "task-close"],
  ["open", subject, "leaf-open"],
  ["result", subject, "leaf-result"],
  ["ask", subject, "ask"],
  ["answer", subject, "answer"],
] as const)("the name of a step is read back: %s %#", (kind, subject, tag) => {
  for (const [epoch, protocol] of [
    [2, 3],
    [1, 2],
    [Number.MAX_SAFE_INTEGER, 10],
  ] as const) {
    for (const path of ["0", "0/10/0", longest]) {
      const written = name({ epoch, protocol, path, kind, subject });
      const digest = written.slice(-43);
      expect(decodeStepName(written)).toEqual({ epoch, protocol, path, tag, digest });
      expect(savedStepOf(written)).toEqual({ name: written, path, kind });
    }
  }
});

it("a path longer than a name can hold is not written", () => {
  expect(refused(() => name({ path: `${longest}0` })).code).toBe("record_too_large");
});

const digest = `${"A".repeat(42)}E`;

it.each([
  "",
  "4:discovery",
  "3",
  "sentinel",
  `4:4:0/3:result`,
  `4:4:0/3:result:${digest}:`,
  `:4:4:0/3:result:${digest}`,
  `4:4:0/3:result:${digest}\n`,
  ...["", "0", "-1", "+2", "02", " 2", "2 ", "2.0", "0x2", "2e0", "9007199254740992", "NaN", "1".repeat(400)].flatMap(
    version => [`${version}:4:0/3:result:${digest}`, `3:${version}:0/3:result:${digest}`],
  ),
  ...["", "1", "0/", "0/01", "/0", "0/3\n", "0/-1", `${longest}0`].map(path => `4:4:${path}:result:${digest}`),
  ...[
    "",
    "Result",
    "leaf-result",
    "task-open",
    "task-enter",
    "discovery",
    "envelope",
    "message",
    "toString",
    "__proto__",
  ].map(tag => `4:4:0/3:${tag}:${digest}`),
  // The last has bits that no digest leaves set, and the one before is of another alphabet.
  ...["", "A".repeat(42), "A".repeat(44), `${"A".repeat(42)}=`, `${"A".repeat(42)}+`, `${"A".repeat(42)}B`].map(
    other => `4:4:0/3:result:${other}`,
  ),
])("a text that names no step is not read: %#", text => {
  expect(decodeStepName(text)).toBeUndefined();
});

it("the digest that the texts above have can be read", () => {
  expect(decodeStepName(`4:4:0/3:result:${digest}`)?.digest).toBe(digest);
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
  const input = "x".repeat(10_000);
  expect(refused(() => about({ input })).code).toBe("record_too_large");
  // A request to a model has a ceiling of its own.
  expect(name({ kind: "ask", subject: { ...subject, input } })).toContain(":ask:");
});
