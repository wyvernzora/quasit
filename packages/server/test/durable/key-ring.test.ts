import { inspect } from "node:util";

import { expect, it } from "vitest";

import { KeyRing } from "../../src/durable/key-ring.js";
import { fakeRing } from "../support/durable/fake-ring.js";
import { fakeKey } from "../support/fake-key.js";

it("refuses a key of another length, a name of another form and a current key it does not have", () => {
  expect(() => new KeyRing("a", { a: Buffer.alloc(31) })).toThrow("A journal key is not 32 bytes");
  expect(() => new KeyRing("a.b", { "a.b": fakeKey(1) })).toThrow("A journal key's name is not 1 to 64 of");
  expect(() => new KeyRing("b", { a: fakeKey(1) })).toThrow("The current journal key is not in the ring");
});

it("keeps its own copy of a key", () => {
  const key = fakeKey(7);
  const ring = new KeyRing("a", { a: key });
  key.fill(0);
  expect(ring.key("a")).toEqual(fakeKey(7));
});

it("shows no key when it is printed or serialized", () => {
  expect(inspect(fakeRing, { depth: 9, showHidden: true })).not.toMatch(/Buffer|02/);
  expect(JSON.stringify(fakeRing)).toBe('{"current":"fake-new"}');
});
