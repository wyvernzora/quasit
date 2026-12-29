import { base64url, decodeProtectedHeader, errors, flattenedDecrypt, FlattenedEncrypt, type FlattenedJWE } from "jose";

const algorithms = { alg: "A256KW", enc: "A256GCM" } as const;
const headerNames = [...Object.keys(algorithms), "kid"].sort().join();

export interface NamedKey {
  /** Stored in the clear with what the key seals. */
  readonly name: string;
  /** 32 bytes. */
  readonly key: Uint8Array;
}

/** The text that was sealed, or why it did not open: `key_missing` when there is no key of the name it gives. */
export type Unsealed =
  { readonly text: string } | { readonly text?: undefined; readonly refused: "key_missing" | "unreadable" };

const unreadable = { refused: "unreadable" } as const;

// A byte order mark at the start is part of the text.
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

/**
 * Seal `text` as the JSON text of a Flattened JWE. Its content key is new each time and wrapped under `key`, whose name
 * is the `kid`. `context` is its additional authenticated data, which it holds in the clear: it opens for no other.
 */
export async function seal({ name, key }: NamedKey, context: string, text: string) {
  const jwe = await new FlattenedEncrypt(Buffer.from(text))
    .setProtectedHeader({ ...algorithms, kid: name })
    .setAdditionalAuthenticatedData(Buffer.from(context))
    .encrypt(key);
  return JSON.stringify(jwe);
}

/**
 * The JWE that a string holds and its key's name, or undefined when its header members are not the three that `seal`
 * writes or its key's name is no string. The other values are the library's to refuse.
 */
function parse(sealed: string) {
  try {
    const jwe = JSON.parse(sealed) as FlattenedJWE;
    const header = decodeProtectedHeader(jwe);
    const { kid } = header;
    const ours = Object.keys(header).sort().join() === headerNames && !jwe.header && !jwe.unprotected;
    return ours && typeof kid === "string" ? { jwe, keyName: kid } : undefined;
  } catch {
    return undefined;
  }
}

/** The name of the key that a string was sealed under, whether or not it opens. */
export const keyNameOf = (sealed: string) => parse(sealed)?.keyName;

/** Open what `seal` made for the same context, with the key that `keyNamed` has for the name it gives. */
export async function unseal(
  keyNamed: (name: string) => Uint8Array | undefined,
  context: string,
  sealed: string,
): Promise<Unsealed> {
  const parsed = parse(sealed);
  if (!parsed) {
    return unreadable;
  }
  const { jwe, keyName } = parsed;
  const key = keyNamed(keyName);
  if (!key) {
    return { refused: "key_missing" };
  }
  // The tag proves only the context that the JWE itself gives, so that must be the one asked for.
  if ((jwe.aad ?? "") !== base64url.encode(context)) {
    return unreadable;
  }
  return decrypt(jwe, key);
}

async function decrypt(jwe: FlattenedJWE, key: Uint8Array): Promise<Unsealed> {
  try {
    const { plaintext } = await flattenedDecrypt(jwe, key, {
      keyManagementAlgorithms: [algorithms.alg],
      contentEncryptionAlgorithms: [algorithms.enc],
    });
    return { text: decoder.decode(plaintext) };
  } catch (error) {
    if (error instanceof errors.JOSEError) {
      return unreadable;
    }
    throw error;
  }
}
