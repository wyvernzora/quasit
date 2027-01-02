import { expect, test } from "vitest";

import type { JsonObject, TaskManifest, TaskRevision } from "@quasit/core";

import { brokenRule, problem } from "../../src/saved/activate/effect/input.js";
import { triggerSource } from "../../src/triggers/source.js";
import { fixedInput } from "../../src/automations/input.js";

const taking = (properties: JsonObject, required: string[] = []) =>
  ({ input: { type: "object", properties, required } }) as unknown as TaskManifest;
const items = { type: "array" };
const moded = taking({ items, mode: { enum: ["quick", "full"] } }, ["items", "mode"]);

test.each([
  ["nothing", moded, { mode: "quick" }, undefined],
  ["a task that takes no items", taking({}), {}, "input_without_items"],
  ["fixed items", moded, { mode: "quick", items: [1] }, "input_holds_items"],
  ["a value that the task does not take", moded, { mode: "slow" }, "input_refused"],
  ["a required property that is not fixed", moded, {}, "input_incomplete"],
])("the fixed input of an automation is refused for %s", (_, manifest, input, code) => {
  expect(brokenRule(() => fixedInput(manifest, { input }, problem))).toBe(code);
});

test.each([
  ["nothing", { properties: { items } }, 60, undefined],
  ["an output without items", {}, 60, "source_without_items"],
  ["an output whose items are no array", { properties: { items: {} } }, 60, "source_without_items"],
  ["a missing interval", { properties: { items } }, undefined, "every_missing"],
])("the source of a poll is refused for %s", (_, output, every, code) => {
  const sources = new Map([["claim", { manifest: { output } } as unknown as TaskRevision]]);
  const trigger = { source: "claim", ...(every !== undefined && { every }), with: {}, overlap: false };
  expect(brokenRule(() => triggerSource(sources, trigger, problem))).toBe(code);
});
