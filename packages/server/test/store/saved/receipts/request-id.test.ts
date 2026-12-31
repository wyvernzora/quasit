import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import { issueCommandWindow } from "../../../../src/store/saved/receipts/request-id.js";
import { fakeKey } from "../../../support/fake-key.js";

import { key } from "./fixture.js";

const window = { restoreEpoch: "3", principal: "someone@example.test", expiresAt: 1_700_000_000_000 };

it("shows all of a window but its principal, under a tag that anyone with the key can compute", () => {
  // Computed apart from this code: each field after its length as 8 bytes, big-endian, under HMAC-SHA-256.
  expect(issueCommandWindow(key, window)).toBe("1.3.1700000000000.Tkoit94ygje-Ghhsqwbe7uey8QmKPEpmRuBfieIZmV0");
});

it.each([
  ["an empty epoch", { restoreEpoch: "" }],
  ["an epoch written another way", { restoreEpoch: "03" }],
  ["an empty principal", { principal: "" }],
  ["a principal that UTF-8 does not carry", { principal: "\ud800" }],
  ["a fraction of a millisecond", { expiresAt: 1.5 }],
  ["an expiry that is no number", { expiresAt: Number.NaN }],
])("is not issued for %s", (_, change) => {
  expect(() => issueCommandWindow(key, { ...window, ...change })).toThrow(
    expect.objectContaining({ code: codes.invalid }),
  );
});

it("is not issued under a short key", () => {
  expect(() => issueCommandWindow(fakeKey(7).subarray(1), window)).toThrow("at least 32 bytes");
});
