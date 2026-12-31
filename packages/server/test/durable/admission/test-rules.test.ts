import { expect, it } from "vitest";

import { codes, type TestPlan } from "@quasit/core";

import { readTestRules } from "../../../src/durable/admission/test-rules.js";
import { maxEnvelopeBytes } from "../../../src/durable/frames/envelope.js";
import { thrownBy } from "../../support/durable/refused.js";

/** Reads what the type of a plan does not take, as a caller that lost the type could give it. */
const read = (plan: unknown) => readTestRules(plan as TestPlan);

it("are the plan's, in one form whatever it leaves out", () => {
  expect(read({})).toStrictEqual({ live: [], answers: {} });
  expect(read({ live: ["kv/set"] })).toStrictEqual({ live: ["kv/set"], answers: {} });
  const answers = { "kv/get": [{ input: { b: 1, a: -0 }, output: { z: 0 } }, { output: {} }] };
  const rules = read({ answers });
  expect(rules).toStrictEqual({ live: [], answers });
  expect(Object.keys(rules.answers["kv/get"]?.[0]?.input ?? {})).toEqual(["b", "a"]);
});

it("are not the caller's to change afterwards", () => {
  const output = { from: "then" };
  const plan = { live: ["kv/get"], answers: { "a/one": [{ output }] } };
  const rules = read(plan);
  plan.live.push("a/two");
  output.from = "later";
  Object.assign(plan.answers, { "a/three": [] });
  expect(rules).toStrictEqual({ live: ["kv/get"], answers: { "a/one": [{ output: { from: "then" } }] } });
});

const fixed = { output: {} };
const long = "x".repeat(1025);

it.each<[string, unknown, string]>([
  ["makes live by a pattern", { live: ["kv/get", "secret/*"] }, "test/live/1 must match pattern"],
  ["makes everything live", { live: ["*"] }, "test/live/0 must match pattern"],
  ["makes nothing live by name", { live: [""] }, "test/live/0 must NOT have fewer than 1 characters"],
  ["makes too long a name live", { live: [long] }, "test/live/0 must NOT have more than 1024 characters"],
  ["makes live what is no name", { live: [1] }, "test/live/0 must be string"],
  ["has no list to make live", { live: "secret" }, "test/live must be array"],
  ["answers by a pattern", { answers: { "secret/*": [fixed] } }, "test/answers must match pattern"],
  ["answers no name", { answers: { "": [fixed] } }, "test/answers must NOT have fewer than 1 characters"],
  ["has a list of answers for no target", { answers: ["secret"] }, "test/answers must be object"],
  ["has one answer in place of a list", { answers: { secret: fixed } }, "test/answers must be array"],
  ["has two answers for any input", { answers: { secret: [fixed, fixed] } }, "test/answers must contain"],
  ["answers without an output", { answers: { secret: [{ input: {} }] } }, "test/answers must have required property"],
  ["answers what is no object", { answers: { secret: [{ output: [1] }] } }, "test/answers must be object"],
  ["matches an input that is no object", { answers: { secret: [{ ...fixed, input: 1 }] } }, "test/answers must be"],
  [
    "says more of an answer",
    { answers: { secret: [{ ...fixed, secret: 1 }] } },
    "test/answers must NOT have additional",
  ],
  ["has another member", { secret: 1 }, "test must NOT have additional properties"],
  ["asks for paid requests", { modelGrants: [] }, "test must NOT have additional properties"],
  ["is no JSON data", { answers: { secret: [{ output: { at: new Date(0) } }] } }, "Expected JSON data"],
])("are refused of a plan that %s, without a word of it", (_, plan, message) => {
  const refused = thrownBy(() => read(plan)) as Error;
  expect(refused).toMatchObject({ name: "QuasitError", code: codes.invalid });
  expect(refused.message.startsWith(message), refused.message).toBe(true);
  expect(refused.message).not.toContain("secret");
});

it("are refused of a plan whose text would be too long, before it is written out", () => {
  // Each level holds the one before it sixteen times, so the text is a thousand million times its first.
  let output: object = { text: "x".repeat(100) };
  for (let level = 0; level < 8; level += 1) {
    output = Object.fromEntries(Array.from({ length: 16 }, (_, index) => [String(index), output]));
  }
  const refused = thrownBy(() => read({ answers: { "a/one": [{ output }] } }));
  expect(refused).toMatchObject({ message: `test must not take more than ${String(maxEnvelopeBytes)} bytes` });
});
