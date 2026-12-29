import { expect, it, vi } from "vitest";

import type { Json } from "@quasit/core";

import { encodeJson } from "../../src/durable/encode-json.js";
import { refused } from "../support/durable/refused.js";

const encode = (value: unknown, maxBytes = 1_000_000) => encodeJson(value as Json, maxBytes);

it.each([
  [{ b: [1, "x", null, true, {}], a: { __proto__: null, c: [] } }, '{"b":[1,"x",null,true,{}],"a":{"c":[]}}'],
  [[0, 1e21, 0.1, 5e-324, 1.7976931348623157e308], "[0,1e+21,0.1,5e-324,1.7976931348623157e+308]"],
  ['é "\n\u0000\ud800 😀', '"é \\"\\n\\u0000\\ud800 😀"'],
  [JSON.parse('{"__proto__":1,"toJSON":2,"2":3,"1":4}'), '{"1":4,"2":3,"__proto__":1,"toJSON":2}'],
])("writes %o as JSON that reads back the same", (value, text) => {
  expect(encode(value)).toBe(text);
  expect(encode(JSON.parse(text))).toBe(text);
});

/** An array nested this many deep. */
function nested(depth: number) {
  let value: Json = [];
  for (let index = 1; index < depth; index += 1) {
    value = [value];
  }
  return value;
}

it("keeps the sign of a zero", () => {
  const text = encode({ a: -0, b: [0, -0] });
  expect(text).toBe('{"a":-0,"b":[0,-0]}');
  const read = JSON.parse(text) as { a: number; b: number[] };
  expect([read.a, ...read.b].map(zero => Object.is(zero, -0))).toEqual([true, false, true]);
});

it.each([
  ["key order", { a: 1, b: 2 }, { b: 2, a: 1 }],
  ["null and absent", { a: null }, {}],
  ["a number and its text", 1, "1"],
  ["item order", [1, 2], [2, 1]],
  ["an array and an object", [], {}],
  ["neighbouring doubles", 0.1 + 0.2, 0.3],
])("tells %s apart", (_, one, other) => {
  expect(encode(one)).not.toBe(encode(other));
});

it("refuses a value that has no text", () => {
  expect(refused(() => encode(undefined)).code).toBe("record_invalid");
});

it("counts bytes, not characters, and stops at the ceiling", () => {
  expect(encode("éé", 6)).toBe('"éé"');
  expect(refused(() => encode("éé", 5)).code).toBe("record_too_large");
});

it("counts no more than the text of a mixed value takes", () => {
  const value = { a: [1, [-2.5, true], [], {}], bc: { d: null, e: "f" }, g: 1e21 };
  const text = JSON.stringify(value);
  expect(encode(value, text.length)).toBe(text);
  expect(refused(() => encode(value, text.length - 1)).code).toBe("record_too_large");
});

it("counts a string before it escapes it", () => {
  const stringify = vi.spyOn(JSON, "stringify");
  expect(refused(() => encode("\u0000".repeat(1000), 10)).code).toBe("record_too_large");
  expect(stringify).not.toHaveBeenCalled();
  stringify.mockRestore();
  expect(refused(() => encode("\u0000", 7)).code).toBe("record_too_large");
});

it("takes an array of 16,777,216 items", () => {
  // Their lengths are compared, since a failed comparison of the texts would print them.
  const text = encode(new Array(16_777_216).fill(0), 68_157_440);
  expect(text.length).toBe(2 * 16_777_216 + 1);
});

it("refuses an array of too many items from its length alone", () => {
  const read = new Set<string>();
  // A few are enough to tell, and every index of the array would not fit in memory.
  const note = (key: string | symbol) => {
    if (read.size < 10) {
      read.add(String(key));
    }
  };
  const items = new Proxy(new Array(16_000_000).fill(0), {
    get: (target, key) => {
      note(key);
      return Reflect.get(target, key) as unknown;
    },
    getOwnPropertyDescriptor: (target, key) => {
      note(key);
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
    ownKeys: target => {
      note("every key");
      return Reflect.ownKeys(target);
    },
  });
  expect(refused(() => encode(items, 1000)).code).toBe("record_too_large");
  expect(read).toEqual(new Set(["length"]));
});

it("refuses a text that the engine cannot hold as too large", () => {
  expect(refused(() => encode("\0".repeat(1e8), 2e8)).code).toBe("record_too_large");
});

it("takes 1,000 levels of nesting and no more", () => {
  expect(encode(nested(1000))).toHaveLength(2000);
  expect(refused(() => encode(nested(1001))).message).toBe("record_invalid: nested too deeply");
});

it("stops on a value whose text would be endless", () => {
  let doubled: Json = "x";
  for (let index = 0; index < 60; index += 1) {
    doubled = [doubled, doubled];
  }
  expect(refused(() => encode(doubled, 1000)).code).toBe("record_too_large");
  const own: { self?: unknown } = {};
  own.self = own;
  expect(refused(() => encode(own, Infinity)).code).toBe("record_invalid");
});
