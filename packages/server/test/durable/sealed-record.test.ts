import { expect, it } from "vitest";

import { KeyRing } from "../../src/durable/key-ring.js";
import { openRecord, sealingKeyId, sealRecord } from "../../src/durable/sealed-record.js";
import { fakeRing, olderRing } from "../support/durable/fake-ring.js";
import { fakeKey } from "../support/fake-key.js";
import { refusal, refused } from "../support/durable/refused.js";

const place = { lineage: "run-1", path: "0/2", kind: "result", version: 1 };
const sealing = { keys: fakeRing, maxBytes: 1000 };
const text = '{"sentinel":"é 😀"}';

const openCode = async (sealed: unknown, at = place, using = sealing) =>
  (await refusal(openRecord(sealed, at, using))).code;

/** The sealed string with another key's name in its protected header. */
function renamed(sealed: string, from: string, to: string) {
  const jwe = JSON.parse(sealed) as { protected: string };
  const header = Buffer.from(jwe.protected, "base64url").toString().replace(`"${from}"`, `"${to}"`);
  return JSON.stringify({ ...jwe, protected: Buffer.from(header).toString("base64url") });
}

it("opens what it sealed", async () => {
  expect(await openRecord(await sealRecord(text, place, sealing), place, sealing)).toBe(text);
});

it.each([
  ["lineage", { lineage: "run-2" }],
  ["path", { path: "0/3" }],
  ["kind", { kind: "close" }],
  ["version", { version: 2 }],
])("does not open for another %s", async (_, other) => {
  expect(await openCode(await sealRecord(text, place, sealing), { ...place, ...other })).toBe("record_unreadable");
});

const operation = { position: 4, name: "4:4:0/2:result:digest" };

it("opens a step's record for that step", async () => {
  const kept = { ...place, operation };
  expect(await openRecord(await sealRecord(text, kept, sealing), kept, sealing)).toBe(text);
});

it.each([
  ["a step", place, { ...place, operation }],
  ["no step", { ...place, operation }, place],
  ["a step of another number", { ...place, operation }, { ...place, operation: { ...operation, position: 5 } }],
  ["a step of another name", { ...place, operation }, { ...place, operation: { ...operation, name: "another" } }],
])("does not open a record as that of %s when it was sealed for another place", async (_, from, to) => {
  expect(await openCode(await sealRecord(text, from, sealing), to)).toBe("record_unreadable");
});

it("tells apart places whose parts read the same when joined", async () => {
  const sealed = await sealRecord(text, { ...place, lineage: 'a","b', path: "c" }, sealing);
  expect(await openCode(sealed, { ...place, lineage: "a", path: 'b","c' })).toBe("record_unreadable");
});

it.each(["", "{}", "null", "plain text", undefined, null, 1, {}])("refuses %o, which was never sealed", async value => {
  expect(await openCode(value)).toBe("record_unreadable");
});

it("names no key for a string that was never sealed", () => {
  expect(refused(() => sealingKeyId("plain text")).code).toBe("record_unreadable");
});

it("seals under the current key, opens under an older one and says when a key is gone", async () => {
  const old = await sealRecord(text, place, { ...sealing, keys: olderRing });
  expect(sealingKeyId(old)).toBe("fake-old");
  expect(await openRecord(old, place, sealing)).toBe(text);
  const sealed = await sealRecord(text, place, sealing);
  expect(sealingKeyId(sealed)).toBe("fake-new");
  expect(await openCode(sealed, place, { ...sealing, keys: olderRing })).toBe("record_key_missing");
  const replaced = new KeyRing("fake-new", { "fake-new": fakeKey(3) });
  expect(await openCode(sealed, place, { ...sealing, keys: replaced })).toBe("record_unreadable");
});

it("binds a record to its key's name, also when two names have one key", async () => {
  const keys = new KeyRing("one", { one: fakeKey(1), two: fakeKey(1) });
  const moved = renamed(await sealRecord(text, place, { ...sealing, keys }), "one", "two");
  expect(sealingKeyId(moved)).toBe("two");
  expect(await openCode(moved, place, { ...sealing, keys })).toBe("record_unreadable");
});

it.each([0, -1, 1.5, Number.NaN, 2 ** 53, "1"])("neither seals nor opens under the version %o", async version => {
  const wrong = { ...place, version: version as number };
  expect((await refusal(sealRecord(text, wrong, sealing))).code).toBe("record_invalid");
  expect(await openCode(await sealRecord(text, place, sealing), wrong)).toBe("record_invalid");
});

it("seals no text over the ceiling, in bytes", async () => {
  const sealed = await sealRecord("é".repeat(500), place, sealing);
  expect(await openRecord(sealed, place, sealing)).toHaveLength(500);
  expect((await refusal(sealRecord("é".repeat(500) + "x", place, sealing))).code).toBe("record_too_large");
});

it("refuses a sealed string over the longest one allowed before it reads it", async () => {
  const long = "k".repeat(64);
  const using = { keys: new KeyRing(long, { [long]: fakeKey(1) }), maxBytes: 1000 };
  const longest = await sealRecord("x".repeat(1000), place, using);
  expect(await openRecord(longest, place, using)).toHaveLength(1000);
  expect(await openCode(longest + " ", place, using)).toBe("record_too_large");
  // It is no JWE, which a string of the longest length is refused for.
  expect(await openCode("x".repeat(longest.length), place, using)).toBe("record_unreadable");
  expect(await openCode("x".repeat(longest.length + 1), place, using)).toBe("record_too_large");
});

it("refuses a sealed string that is within the longest one allowed and holds more than the ceiling", async () => {
  // The name of its key is shorter than the longest.
  const more = await sealRecord("x".repeat(1001), place, { ...sealing, maxBytes: 1001 });
  expect(await openCode(more)).toBe("record_too_large");
});

it("refuses a text that UTF-8 cannot hold", async () => {
  expect((await refusal(sealRecord("\ud800", place, sealing))).code).toBe("record_invalid");
});
