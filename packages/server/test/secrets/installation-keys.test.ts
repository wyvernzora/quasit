import { expect, it } from "vitest";

import { installationKeys } from "../../src/secrets/installation-keys.js";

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
