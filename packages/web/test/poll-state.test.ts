import { expect, test } from "vitest";

import { type PollState, settle } from "../src/poll-state.js";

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
