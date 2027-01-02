import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import { installationKeys } from "../../src/secrets/installation-keys.js";
import { fakeKey } from "../support/fake-key.js";

const hex = (key: Uint8Array) => Buffer.from(key).toString("hex");

it("derives the same three keys for ever, since what a database holds opens with no others", () => {
  const made = Buffer.from(Array.from({ length: 32 }, (_, index) => index)).toString("base64");
  const { secretKey, receiptKey, runKeys } = installationKeys(made);
  // Made by another implementation of HKDF.
  expect([hex(secretKey), hex(receiptKey), runKeys.current, hex(runKeys.keys["1"])]).toEqual([
    "20f919f516e6f70b1a778a121dfa8f183429d089f30814a0086f426589f90711",
    "f3b445c6e75e957a3ae7a10d6d6bbe51107c279ea755b203610a317903403509",
    "1",
    "ed52322087031ccdacdecc7178ad61d958a060bbfb2c53c277107f3a85341de9",
  ]);
});

const valid = fakeKey(1).toString("base64");

it.each([
  ["empty", ""],
  ["31 bytes", fakeKey(1).subarray(1).toString("base64")],
  ["33 bytes", Buffer.alloc(33, 1).toString("base64")],
  ["URL-safe", fakeKey(0xfb).toString("base64url") + "="],
  ["with a line break", valid + "\n"],
  ["with padding bits set", valid.slice(0, 42) + "F="],
])("refuses a key that is %s, naming the variable and not the text", (_, text) => {
  const message = "QUASIT_ENCRYPTION_KEY is not the base64 of exactly 32 bytes";
  expect(() => installationKeys(text)).toThrow(expect.objectContaining({ code: codes.invalid, message }) as Error);
});
