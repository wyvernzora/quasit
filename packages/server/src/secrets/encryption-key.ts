import { codes, QuasitError } from "@quasit/core";

/** The environment variable that holds the key of the secret store, which `main` takes out of the environment. */
export const keyVariable = "QUASIT_ENCRYPTION_KEY";

/**
 * The 32 bytes that `text` holds as standard, padded base64, or undefined without text. Anything else is refused with a
 * message that names the variable and never its content, so a server never runs with a key its operator did not mean.
 */
export function encryptionKey(text: string | undefined) {
  if (text === undefined) {
    return undefined;
  }
  const key = Buffer.from(text, "base64");
  // Decoding skips what is not base64, so only text that encodes the bytes back exactly is the key.
  if (key.length !== 32 || key.toString("base64") !== text) {
    throw new QuasitError(codes.invalid, `${keyVariable} is not the base64 of exactly 32 bytes`);
  }
  return key;
}
