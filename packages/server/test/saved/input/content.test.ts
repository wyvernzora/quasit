import { expect, it } from "vitest";

import { BodyReader } from "../../../src/saved/input/reader.js";
import type { BodyRefusal } from "../../../src/saved/input/refusal.js";
import { outcome, readParts } from "../../support/saved/body-streams.js";

const reader = new BodyReader();

/** The body in two parts, cut at each place in turn, and then a byte at a time. */
function* cuts(body: string | Buffer) {
  const bytes = Buffer.from(body);
  for (let at = 0; at <= bytes.length; at += 1) {
    yield [bytes.subarray(0, at), bytes.subarray(at)];
  }
  yield Array.from(bytes, byte => Uint8Array.of(byte));
}

async function outcomes(body: string | Buffer) {
  const found = new Set<string>();
  for (const parts of cuts(body)) {
    const result = await outcome(readParts(reader, parts));
    found.add(typeof result === "string" ? result : JSON.stringify(result));
  }
  return [...found];
}

it.each([
  ["the same spelling", '{"ab":1,"ab":1}'],
  ["an escaped letter", '{"ab":1,"a\\u0062":2}'],
  ["in a nested object, after another", '{"x":[{"ab":{"ab":1},"c":[{}],"\\u0061b":2}]}'],
])("refuses a name written twice in one object, however it is split: %s", async (_case, body) => {
  expect(await outcomes(body)).toEqual(["repeated_name"]);
});

it("takes one name in several objects, however it is split", async () => {
  const body = '{"ab":{"ab":1},"c":[{"ab":2},{"\\u0061b":3}],"d":"ab","AB":4}';
  expect(await outcomes(body)).toEqual([JSON.stringify({ value: JSON.parse(body) as unknown })]);
});

it.each([
  ["an object in its written order", '{"b":1,"a":[true,false,null],"c":{}}'],
  ["text of one to four bytes a character", '["aé€😀","\\ud83d\\ude00","\\u0000\\"\\\\\\/"]'],
  ["numbers", "[0,-1,1.5,1e21,5e-324,1.7976931348623157e308,1e-400]"],
])("keeps %s, however it is split", async (_case, body) => {
  expect(await outcomes(body)).toEqual([JSON.stringify({ value: JSON.parse(body) as unknown })]);
});

it("keeps a name of the prototype as an own property", async () => {
  const value = (await readParts(reader, ['{"__proto__":{"admin":true},"constructor":1}'])) as object;
  expect(Object.entries(value)).toEqual([
    ["__proto__", { admin: true }],
    ["constructor", 1],
  ]);
  expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
  expect("admin" in value).toBe(false);
});

it.each<[string, string | Buffer]>([
  ["nothing", ""],
  ["an open array", '["secret"'],
  ["a second value", '"secret" 1'],
  ["a comma at the end", '["secret",]'],
  ["a byte that is not UTF-8", Buffer.from('"secret\xff"', "latin1")],
  ["a high surrogate alone", '"secret\\ud800"'],
  ["a number past the largest", "[1e400]"],
])("refuses %s, however it is split", async (_case, body) => {
  expect(await outcomes(body)).toEqual(["malformed"]);
});

it.each(['["secret",]', '{"secret":1,"secret":2}'])("says nothing of a refused body: %s", async body => {
  const error = await readParts(reader, [body]).catch((thrown: unknown) => thrown as BodyRefusal);
  expect(error).toMatchObject({ name: "BodyRefusal", code: "invalid" });
  expect(error).not.toHaveProperty("cause");
  expect(JSON.stringify(error) + String((error as BodyRefusal).stack)).not.toContain("secret");
});
