import { inspect } from "node:util";

import { expect, it } from "vitest";

import { codes, type Json, type JsonObject, type QuasitError } from "@quasit/core";

import { snapshotJson } from "../src/snapshot-json.js";

import { buried, nest, objects } from "./support/nested.js";

/** The code a value is refused with, or undefined. The error must hold nothing of the value. */
function refusal(value: Json) {
  try {
    snapshotJson(value as JsonObject);
    return undefined;
  } catch (error) {
    expect(inspect(error, { depth: Infinity })).not.toContain(buried);
    return (error as QuasitError).code;
  }
}

it.each([
  ["objects", (inner: Json) => ({ a: inner })],
  ["arrays", (inner: Json) => [inner]],
  ["objects and arrays", (inner: Json, level: number) => (level % 2 ? { a: inner } : [inner])],
])("accepts %s nested 256 deep and refuses deeper ones", (_, wrap) => {
  for (const count of [1, 255, 256, 257, 10_000, 100_000, 1_000_000]) {
    expect(refusal(nest(count, wrap)), String(count)).toBe(count <= 256 ? undefined : codes.invalid);
  }
});

it("counts an empty container as one", () => {
  expect(refusal(nest(255, inner => (inner === buried ? [{}] : [inner])))).toBeUndefined();
  expect(refusal(nest(256, inner => (inner === buried ? [{}] : [inner])))).toBe(codes.invalid);
});

it("counts a repeated reference at its depth in each of its places", () => {
  const shared = objects(100);
  const beside = (levels: number) => ({
    first: shared,
    second: nest(levels, inner => [inner === buried ? shared : inner]),
  });
  expect(refusal(beside(155))).toBeUndefined();
  expect(refusal(beside(156))).toBe(codes.invalid);
});

it("counts what lies inside a repeated reference that another one holds", () => {
  const shared = objects(100);
  const holder = [shared];
  const beside = (levels: number) => [shared, holder, nest(levels, inner => [inner === buried ? holder : inner])];
  expect(refusal(beside(154))).toBeUndefined();
  expect(refusal(beside(155))).toBe(codes.invalid);
});

it("measures a value whose repeated references would expand without end", () => {
  let doubled: Json = {};
  for (let level = 1; level < 256; level++) {
    doubled = [doubled, doubled];
  }
  expect(refusal(doubled)).toBeUndefined();
  expect(refusal([doubled])).toBe(codes.invalid);
});

it.each([
  ["a hole", Array<Json>(1)],
  ["a hole and a named property", Object.assign(Array<Json>(1), { extra: 1 })],
])("refuses an array with %s", (_, sparse) => {
  expect(refusal({ a: sparse })).toBe(codes.invalid);
});

it("refuses a cycle", () => {
  const cyclic: JsonObject = {};
  cyclic.self = [cyclic];
  expect(refusal(cyclic)).toBe(codes.invalid);
});
