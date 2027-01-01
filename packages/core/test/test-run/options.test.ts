import { expect, it } from "vitest";

import { codes, type TestPlan } from "@quasit/core";

import { evaluating } from "../support/evaluating.js";
import { callThrough, counted, task } from "../support/test-run.js";

it.each([
  ["null", null],
  ["false", false],
  ["an array", []],
  ["an unknown member", { skip: true }],
  ["live that is not a list", { live: "store/get" }],
  ["live with a non-string", { live: ["store/get", 1] }],
  ["answers that are a list", { answers: [] }],
  ["answers that are not lists", { answers: { "store/get": { output: {} } } }],
  ["an answer with an unknown member", { answers: { "store/get": [{ output: {}, live: true }] } }],
  ["an answer whose input is not an object", { answers: { "store/get": [{ input: [], output: {} }] } }],
  ["an answer whose output is not an object", { answers: { "store/get": [{ output: [] }] } }],
])("refuses a test of %s before anything is recorded, and calls nothing", async (_, test) => {
  const host = counted("store/get");
  const root = task("root", [{ alias: "get", target: "store/get" }]);
  const { evaluate, opened } = evaluating([root], { root: callThrough }, { tools: [host] });
  const { ended, records } = await evaluate("root", { alias: "get", args: { key: "k" } }, test as unknown as TestPlan);
  expect(ended).toMatchObject({ code: codes.invalid });
  expect(records).toEqual([]);
  expect(host.execute).not.toHaveBeenCalled();
  expect(opened).toEqual([]);
});
