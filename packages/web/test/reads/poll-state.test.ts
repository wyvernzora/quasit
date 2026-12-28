import { expect, test } from "vitest";

import { type PollState, reads, requestLog, settle } from "../../src/reads/poll-state.js";

const shown: PollState<string> = { key: "B", data: "B's runs" };

test("an answer or a failure of a request that a later one replaced changes nothing", () => {
  // A late answer for filter A, after the list moved to filter B, must not replace B's runs.
  expect(settle(shown, "A", false, { data: "A's runs" })).toBe(shown);
  // An older poll of a trace must not replace the newer snapshot.
  expect(settle(shown, "B", false, { data: "older snapshot" })).toBe(shown);
  expect(settle(shown, "A", false, { error: "unavailable" })).toBe(shown);
});

test("the latest request's answer is kept, and its failure keeps an answer only of the same key", () => {
  expect(settle(shown, "B", true, { data: "B again" })).toEqual({ key: "B", data: "B again" });
  expect(settle(shown, "B", true, { error: "unavailable" })).toEqual({ ...shown, error: "unavailable" });
  // A failed request for filter C does not keep B's runs, or the cursor they gave, under C.
  expect(settle(shown, "C", true, { error: "unavailable" })).toEqual({ key: "C", error: "unavailable" });
});

test("a tick starts no request while one for the same key is in flight, so a slow answer is still shown", () => {
  const log = requestLog();
  const first = log.begin("runs", false);
  expect(first).toBe(1);
  expect(log.begin("runs", false)).toBeUndefined();
  expect(log.begin("runs", false)).toBeUndefined();
  expect(first !== undefined && log.end(first)).toBe(true);
  expect(log.begin("runs", false)).toBe(2);
});

test("a new key or a forced read starts at once, and the request it replaced no longer counts", () => {
  const log = requestLog();
  const old = log.begin("A", false) ?? 0;
  const other = log.begin("B", false) ?? 0;
  expect(other).toBe(2);
  expect(log.end(old)).toBe(false);
  // The newer request is still in flight, so a tick for its key waits for it.
  expect(log.begin("B", false)).toBeUndefined();
  const forced = log.begin("B", true) ?? 0;
  expect(log.end(other)).toBe(false);
  expect(log.end(forced)).toBe(true);
});

test("a tick waits while any request for its key is in flight, also one a forced read replaced", () => {
  const log = requestLog();
  const first = log.begin("A", false) ?? 0;
  const forced = log.begin("A", true) ?? 0;
  expect(log.end(forced)).toBe(true);
  // The first request still reads the same key, so a tick now would overlap it.
  expect(log.begin("A", false)).toBeUndefined();
  expect(log.end(first)).toBe(false);
  expect(log.begin("A", false)).toBe(3);
});

test("a key read again after another starts at once, even while its earlier request is in flight", () => {
  const log = requestLog();
  const a = log.begin("A", false) ?? 0;
  log.begin("B", false);
  const again = log.begin("A", false) ?? 0;
  expect(again).toBe(3);
  expect(log.end(a)).toBe(false);
  expect(log.end(again)).toBe(true);
});

test("a poll with an interval reads only while active, and one without reads once for each key", () => {
  expect(reads(3000, false)).toBe(false);
  expect(reads(3000, true)).toBe(true);
  expect(reads(0, false)).toBe(true);
});
