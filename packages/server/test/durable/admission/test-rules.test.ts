import { expect, it } from "vitest";

import { codes, type Json, limitsFor, type TestPlan } from "@quasit/core";

import { readTestRules, refuseOtherGrants, refuseOtherRules } from "../../../src/durable/admission/test-rules.js";
import { maxEnvelopeBytes } from "../../../src/durable/frames/envelope.js";
import { bare } from "../../support/durable/bare.js";
import { taskOf } from "../../support/durable/graph.js";
import { refused, thrownBy } from "../../support/durable/refused.js";

/** Reads what the type of a plan does not take, as a caller that lost the type could give it. */
const read = (plan: unknown, modelGrants?: unknown) =>
  readTestRules({ plan: plan as TestPlan, modelGrants: modelGrants as Json | undefined }, limitsFor());

it("are the plan's, in one form whatever it leaves out", () => {
  expect(read({})).toStrictEqual({ live: [], answers: {}, modelGrants: [] });
  expect(read({ live: ["kv/set"] })).toStrictEqual({ live: ["kv/set"], answers: {}, modelGrants: [] });
  const answers = { "kv/get": [{ input: { b: 1, a: -0 }, output: { z: 0 } }, { output: {} }] };
  const rules = read({ answers });
  expect(rules).toStrictEqual({ live: [], answers, modelGrants: [] });
  expect(Object.keys(rules?.answers["kv/get"]?.[0]?.input ?? {})).toEqual(["b", "a"]);
});

it("are not the caller's to change afterwards", () => {
  const output = { from: "then" };
  const plan = { live: ["kv/get"], answers: { "a/one": [{ output }] } };
  const rules = read(plan);
  plan.live.push("a/two");
  output.from = "later";
  Object.assign(plan.answers, { "a/three": [] });
  const answers = { "a/one": [{ output: { from: "then" } }] };
  expect(rules).toStrictEqual({ live: ["kv/get"], answers, modelGrants: [] });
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
  ["asks for paid requests", { modelGrants: [] }, "test must be a test plan, without the model grants of a start"],
  ["is null", null, "test must be a test plan"],
  ["is a list", ["secret"], "test must be a test plan"],
  ["is no JSON data", { answers: { secret: [{ output: { at: new Date(0) } }] } }, "Expected JSON data"],
])("are refused of a plan that %s, without a word of it", (_, plan, message) => {
  const thrown = thrownBy(() => read(plan)) as Error;
  expect(thrown).toMatchObject({ name: "QuasitError", code: codes.invalid });
  expect(thrown.message.startsWith(message), thrown.message).toBe(true);
  expect(thrown.message).not.toContain("secret");
});

it("are refused of a plan whose text would be too long, before it is written out", () => {
  // Each level holds the one before it sixteen times, so the text is a thousand million times its first.
  let output: object = { text: "x".repeat(100) };
  for (let level = 0; level < 8; level += 1) {
    output = Object.fromEntries(Array.from({ length: 16 }, (_, index) => [String(index), output]));
  }
  const thrown = thrownBy(() => read({ answers: { "a/one": [{ output }] } }));
  expect(thrown).toMatchObject({ message: `test must not take more than ${String(maxEnvelopeBytes)} bytes` });
});

const grant = { task: "jobs/sum", revision: "a1", provider: "acme", model: "large", maxRequests: 2, maxTokens: 100 };

it("have the model grants of the start, which nobody can change afterwards", () => {
  const given = [{ ...grant }];
  const rules = read({}, given);
  Object.assign(given[0] ?? {}, { maxRequests: 1000 });
  given.push({ ...grant, model: "larger" });
  expect(rules).toStrictEqual({ live: [], answers: {}, modelGrants: [grant] });
});

it("of a run that is no test are none, and it can have no model grants", () => {
  expect(read(undefined)).toBeUndefined();
  for (const grants of [[grant], [], null]) {
    const thrown = thrownBy(() => read(undefined, grants));
    expect(thrown).toMatchObject({ code: codes.invalid, message: "Model grants need a test plan" });
  }
});

it.each<[string, unknown, string]>([
  ["a pattern", [{ ...grant, model: "*" }], "modelGrants/0/model must match pattern"],
  ["more than the run's limits", [{ ...grant, maxTokens: 1e12 }], "modelGrants/0/maxTokens must not be over"],
  ["two for the same names", [grant, { ...grant, maxTokens: 1 }], "modelGrants/1 must not have the task"],
  ["none, but null", null, "modelGrants must be array"],
])("are refused with model grants of %s", (_, grants, message) => {
  const thrown = thrownBy(() => read({}, grants)) as Error;
  expect(thrown).toMatchObject({ name: "QuasitError", code: codes.invalid });
  expect(thrown.message.startsWith(message), thrown.message).toBe(true);
});

it("are for the tasks that the run reaches, each at its very revision", () => {
  const task = taskOf("jobs/sum");
  const rules = { live: [], answers: {} };
  const refusalOf = (given: object) =>
    thrownBy(() => {
      const first = { ...grant, revision: task.revision };
      refuseOtherGrants([task], { ...rules, modelGrants: [first, { ...first, model: "small", ...given }] });
    });
  expect(refusalOf({})).toBeUndefined();
  const rule = "must be for a task that the run can reach, at the revision that it is admitted with";
  for (const other of [{ revision: "a1" }, { task: "jobs/other" }]) {
    expect(refusalOf(other)).toMatchObject({ code: codes.invalid, message: `modelGrants/1 ${rule}` });
  }
});

it("are refused of an opened envelope that admission would not have made", () => {
  const { terms, limits } = bare;
  const rules = { live: [], answers: {}, modelGrants: [grant] };
  const own = { ...terms, state: "private" } as const;
  const check = (given: Partial<Parameters<typeof refuseOtherRules>[0]>) => () => {
    refuseOtherRules({ test: rules, terms: own, limits, ...given });
  };
  expect(thrownBy(check({}))).toBeUndefined();
  const over = "record_invalid: the model grants are for another run";
  expect(refused(check({ limits: { ...limits, maxTokens: 99 } })).message).toBe(over);
  expect(refused(check({ limits: { ...limits, maxModelRequests: 1 } })).message).toBe(over);
  expect(refused(check({ test: { ...rules, modelGrants: [grant, { ...grant, maxTokens: 1 }] } })).message).toBe(over);
  expect(refused(check({ terms })).message).toBe("record_invalid: the terms are for another state");
});
