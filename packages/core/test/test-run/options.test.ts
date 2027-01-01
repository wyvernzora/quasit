import { expect, it } from "vitest";

import {
  codes,
  type EvaluatedRun,
  evaluateRun,
  inMemoryCatalog,
  type Invocation,
  type JsonObject,
  type TestPlan,
} from "@quasit/core";

import { evaluating } from "../support/evaluating.js";
import { ending, memoryJournal } from "../support/journal.js";
import { callsOf } from "../support/recording/observations.js";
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

it("reads a test plan that the options inherit, once", async () => {
  const host = counted("store/get");
  const execution = ({ call, drained }: Invocation) => ({
    run: (input: JsonObject) => {
      const reply = call("get", input);
      drained?.();
      return reply;
    },
    dispose: () => Promise.resolve(),
  });
  const fake = {
    versions: [1],
    open: (_artifact: unknown, _contract: unknown, invocation: Invocation) => Promise.resolve(execution(invocation)),
    close: () => Promise.resolve(),
  };
  const tasks = inMemoryCatalog([task("root", [{ alias: "get", target: "store/get" }])]);
  const plans: TestPlan[] = [{}, { live: ["store/get"] }];
  const inherited = {
    get test() {
      return plans.shift();
    },
  };
  const run = Object.assign(Object.create(inherited) as EvaluatedRun, { task: "root", input: {} });
  const { records, ...journal } = memoryJournal();
  const { result } = evaluateRun({ tasks, drivers: { fake }, tools: [host], policy: () => true }, run, journal);
  expect(await ending(result)).toMatchObject({ code: codes.tool });
  expect(host.execute).not.toHaveBeenCalled();
  expect(plans).toHaveLength(1);
  expect(callsOf(records, "store/get")).toMatchObject([{ issue: { body: { mode: "refused" } } }]);
});
