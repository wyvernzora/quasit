import { hkdfSync } from "node:crypto";

import { codes, QuasitError } from "@quasit/core";

import { encryptionKey, keyVariable } from "./encryption-key.js";

/**
 * 32 bytes for one use, by HKDF (RFC 5869) with SHA-256 from the 32 random bytes of the operator, without a salt. What a
 * database holds opens with these bytes alone, so neither this nor a name below can change while there is one.
 */
const derived = (key: Uint8Array, use: "quasit secrets 1" | "quasit receipts 1" | "quasit runs 1") =>
  new Uint8Array(hkdfSync("sha256", key, "", use, 32));

/** The keys of a server of saved tasks, each derived from the one that `text`, the value of the variable, holds. */
export function installationKeys(text: string | undefined) {
  const key = encryptionKey(text);
  if (!key) {
    throw new QuasitError(codes.invalid, `Set ${keyVariable} to the base64 of 32 random bytes`);
  }
  return {
    /** Wraps the key that each value of a secret is encrypted with. */
    secretKey: derived(key, "quasit secrets 1"),
    /** Authenticates the IDs of commands and what their receipts are compared by. */
    receiptKey: derived(key, "quasit receipts 1"),
    /** What seals the records of runs, under the name that is stored with each. */
    runKeys: { current: "1", keys: { 1: derived(key, "quasit runs 1") } },
  };
}
