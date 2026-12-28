import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const algorithm = "aes-256-gcm";
const nonceBytes = 12;
const tagBytes = 16;

/**
 * Encrypt `value` with AES-256-GCM under a fresh random nonce, with `name` as additional authenticated data, so that a
 * sealed value moved under another name does not open. Answers the nonce, the ciphertext and the tag, in that order.
 */
export function seal(key: Uint8Array, name: string, value: string) {
  const nonce = randomBytes(nonceBytes);
  const cipher = createCipheriv(algorithm, key, nonce, { authTagLength: tagBytes });
  cipher.setAAD(Buffer.from(name, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([nonce, ciphertext, cipher.getAuthTag()]);
}

/** The value `seal` sealed under `name` with `key`, or undefined when another key, another name or a change fails it. */
export function unseal(key: Uint8Array, name: string, sealed: Uint8Array) {
  if (sealed.length < nonceBytes + tagBytes) {
    return undefined;
  }
  const decipher = createDecipheriv(algorithm, key, sealed.subarray(0, nonceBytes), { authTagLength: tagBytes });
  decipher.setAAD(Buffer.from(name, "utf8"));
  decipher.setAuthTag(sealed.subarray(sealed.length - tagBytes));
  try {
    return Buffer.concat([
      decipher.update(sealed.subarray(nonceBytes, sealed.length - tagBytes)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return undefined;
  }
}
