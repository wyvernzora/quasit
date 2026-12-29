import { expect, test } from "vitest";

import { fixedAnswer, recordedMocks, runSource } from "../../../src/task/test-panel/recorded.js";
import { type CallSpec, runOf } from "../../support/test-runs.js";

// helpdesk/triage calls route, which calls classify while triage, meanwhile, calls classify itself and reads kv/get.
const run = runOf([
  { id: "root", name: "helpdesk/triage", at: 0, input: { ticket: { id: 1 } }, output: { group: "billing" } },
  { id: "r", parent: "root", name: "helpdesk/route", at: 1, input: { subject: "a" }, output: { group: "billing" } },
  { id: "c1", parent: "root", name: "helpdesk/classify", at: 2, input: { subject: "a" }, output: { category: "x" } },
  { id: "k", parent: "root", name: "kv/get", task: false, at: 3, input: { key: "1" }, output: { found: false } },
  { id: "c2", parent: "r", name: "helpdesk/classify", at: 4, input: { subject: "b" }, output: { category: "y" } },
  { id: "w", parent: "root", name: "kv/set", task: false, at: 5, input: { key: "1" }, output: {}, error: "tool" },
  { id: "p", parent: "root", name: "__proto__", at: 6, input: {}, output: { a: 1 } },
  { id: "n", parent: "root", name: "constructor", at: 7, output: { a: 1 } },
]);

test("a run's source is its root's input and, by target, the entries of the calls below the root that answered", () => {
  const { input, recorded } = runSource(run);
  expect(input).toEqual({ ticket: { id: 1 } });
  expect([...recorded.keys()]).toEqual(["helpdesk/route", "helpdesk/classify", "kv/get", "__proto__"]);
  // The tree lists route's own classify first, under route, though triage's started first.
  expect(recorded.get("helpdesk/classify")).toEqual([
    { input: { subject: "a" }, output: { category: "x" } },
    { input: { subject: "b" }, output: { category: "y" } },
  ]);
  expect(recorded.get("__proto__")).toEqual([{ output: { a: 1 } }]);
});

test("calls that started in the same millisecond are taken in the order their starts stand in the trace", () => {
  const same = runOf([
    { id: "root", name: "helpdesk/triage", at: 0, input: {}, output: {} },
    { id: "r", parent: "root", name: "helpdesk/route", at: 5, input: {}, output: {} },
    { id: "c1", parent: "root", name: "helpdesk/classify", at: 5, input: { subject: "a" }, output: { category: "x" } },
    { id: "c2", parent: "r", name: "helpdesk/classify", at: 5, input: { subject: "b" }, output: { category: "y" } },
  ]);
  // The tree lists route's own classify first, under route; its start stands after triage's.
  expect(runSource(same).recorded.get("helpdesk/classify")).toEqual([
    { input: { subject: "a" }, output: { category: "x" } },
    { input: { subject: "b" }, output: { category: "y" } },
  ]);
});

test("the root, a failed call and a call whose input was not recorded record nothing", () => {
  const { recorded } = runSource(run);
  expect(recorded.has("helpdesk/triage")).toBe(false);
  expect(recorded.has("kv/set")).toBe(false);
  expect(recorded.has("constructor")).toBe(false);
});

// A source run whose calls below the root all call `target` with the inputs and outputs given.
const callsOf = (target: string, calls: readonly (readonly [Record<string, unknown>, Record<string, unknown>])[]) =>
  runOf([
    { id: "root", name: "t", at: 0, input: {}, output: {} },
    ...calls.map(([input, output], at): CallSpec => ({
      id: "c" + String(at),
      parent: "root",
      name: target,
      at,
      input,
      output,
    })),
  ]);

test("a target recorded once, or several times with one input, is sent its first answer for any input", () => {
  expect(runSource(callsOf("a", [[{ a: 1 }, { b: 1 }]])).recorded.get("a")).toEqual([{ output: { b: 1 } }]);
  const same = callsOf("a", [
    [{ a: 1, c: [1, 2] }, { b: 1 }],
    [{ c: [1, 2], a: 1 }, { b: 2 }],
  ]);
  expect(runSource(same).recorded.get("a")).toEqual([{ output: { b: 1 } }]);
});

test("a target recorded with several inputs is sent each input's first answer, matched on its input", () => {
  const several = callsOf("a", [
    [{ a: 1 }, { b: 1 }],
    [{ a: 2 }, { b: 2 }],
    [{ a: 1 }, { b: 3 }],
  ]);
  expect(runSource(several).recorded.get("a")).toEqual([
    { input: { a: 1 }, output: { b: 1 } },
    { input: { a: 2 }, output: { b: 2 } },
  ]);
});

test("inputs equal but for the order of their keys or the sign of a zero are one input, the first answer winning", () => {
  const equal = callsOf("a", [
    [{ x: { p: 1, q: [0, { r: 2, s: 3 }] } }, { b: 1 }],
    [{ y: 1 }, { b: 2 }],
    [{ x: { q: [-0, { s: 3, r: 2 }], p: 1 } }, { b: 3 }],
    [{ x: { p: 1, q: [{ r: 2, s: 3 }, 0] } }, { b: 4 }],
  ]);
  expect(runSource(equal).recorded.get("a")).toEqual([
    { input: { x: { p: 1, q: [0, { r: 2, s: 3 }] } }, output: { b: 1 } },
    { input: { y: 1 }, output: { b: 2 } },
    // An array's order counts.
    { input: { x: { p: 1, q: [{ r: 2, s: 3 }, 0] } }, output: { b: 4 } },
  ]);
});

test("a recorded target, mocked, starts with its first recorded answer as JSON", () => {
  const mocks = recordedMocks(runSource(run).recorded);
  expect(mocks.get("helpdesk/classify")).toBe('{"category":"x"}');
  expect(mocks.get("__proto__")).toBe('{"a":1}');
  expect(mocks.has("kv/set")).toBe(false);
});

test("a pin answers any input when one of its entries is a fixed answer", () => {
  const keyed = { input: { a: 1 }, output: {} };
  expect([[{ output: {} }], [keyed, { output: {} }], [keyed], [], undefined].map(fixedAnswer)).toEqual([
    true,
    true,
    false,
    false,
    false,
  ]);
});
