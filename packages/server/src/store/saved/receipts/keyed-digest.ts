import { createHmac } from "node:crypto";

import { codes, QuasitError } from "@quasit/core";

/**
 * HMAC-SHA-256 of the fields, each after its length in bytes as an unsigned 64-bit big-endian number, so that no two
 * lists of fields are the same bytes. The first field says what the digest is for, since one key serves several uses.
 * Text is digested as UTF-8, which only well-formed text survives unchanged.
 */
export function keyedDigest(key: Uint8Array, fields: readonly [purpose: string, ...(string | Uint8Array)[]]) {
  if (key.byteLength < 32) {
    throw new QuasitError(codes.invalid, "The key of command receipts must have at least 32 bytes");
  }
  const hmac = createHmac("sha256", key);
  for (const field of fields) {
    const bytes = typeof field === "string" ? Buffer.from(field) : field;
    const length = Buffer.alloc(8);
    length.writeBigUInt64BE(BigInt(bytes.byteLength));
    hmac.update(length).update(bytes);
  }
  return hmac.digest();
}
