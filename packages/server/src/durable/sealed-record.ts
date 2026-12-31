import { keyNameOf, seal, unseal } from "../sealing/jwe.js";

import { type KeyRing, maxKeyNameLength } from "./key-ring.js";
import { RecordRefusal, refusalCodes } from "./refusal.js";

/** The step of the library that keeps a record. */
export interface Operation {
  /** The number that the library gives the step. */
  readonly position: number;
  /** The whole name that the library keeps of it. */
  readonly name: string;
}

/** Where a record belongs. It opens only for the place it was sealed for. */
export interface RecordPlace {
  /** The ID that a run and its forks share. */
  readonly lineage: string;
  readonly path: string;
  readonly kind: string;
  /** The version of the schema that the record's kind had. */
  readonly version: number;
  /** Absent for a record that no step keeps, which then does not open as that of one. */
  readonly operation?: Operation;
}

export interface Sealing {
  readonly keys: KeyRing;
  /** The most bytes the record's text may have, in UTF-8. */
  readonly maxBytes: number;
}

/** The place as one text that no other place has. */
function contextOf({ lineage, path, kind, version, operation }: RecordPlace) {
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new RecordRefusal(refusalCodes.invalid, "not a version");
  }
  const ofStep = operation ? [operation.position, operation.name] : [];
  return JSON.stringify(["quasit journal", lineage, path, kind, version, ...ofStep]);
}

const base64Length = (bytes: number) => Math.ceil((bytes * 4) / 3);

const emptyJwe = { ciphertext: "", iv: "", tag: "", encrypted_key: "", aad: "", protected: "" };
const longestHeader = { alg: "A256KW", enc: "A256GCM", kid: "k".repeat(maxKeyNameLength) };

/**
 * The most characters that a sealed text of `maxBytes` bytes can have. They are the JSON around the JWE's six members,
 * and the unpadded base64url of each: the 12-byte nonce, the 16-byte tag, the content key, which is 32 bytes and 8 more
 * once wrapped, the header under the longest key name, the context, and the ciphertext, which is as long as the text.
 */
const longestSealed = (maxBytes: number, context: string) =>
  [12, 16, 40, JSON.stringify(longestHeader).length, Buffer.byteLength(context), maxBytes]
    .map(base64Length)
    .reduce((sum, length) => sum + length, JSON.stringify(emptyJwe).length);

/** The name of the key a string was sealed under, whether or not it opens. */
export function sealingKeyId(sealed: string) {
  const id = keyNameOf(sealed);
  if (id === undefined) {
    throw new RecordRefusal(refusalCodes.unreadable);
  }
  return id;
}

/** Seal a record's text for one place under the ring's current key. */
export async function sealRecord(text: string, place: RecordPlace, { keys, maxBytes }: Sealing) {
  if (Buffer.byteLength(text) > maxBytes) {
    throw new RecordRefusal(refusalCodes.tooLarge);
  }
  // UTF-8 has no lone surrogate, so one would come back as another character.
  if (!text.isWellFormed()) {
    throw new RecordRefusal(refusalCodes.invalid, "not well-formed Unicode");
  }
  const key = keys.key(keys.current);
  if (!key) {
    throw new RecordRefusal(refusalCodes.keyMissing);
  }
  return seal({ name: keys.current, key }, contextOf(place), text);
}

/**
 * The text that was sealed for `place`. `sealed` is whatever the database held. Its length is checked before anything
 * else reads it.
 */
export async function openRecord(sealed: unknown, place: RecordPlace, { keys, maxBytes }: Sealing) {
  if (typeof sealed !== "string") {
    throw new RecordRefusal(refusalCodes.unreadable);
  }
  const context = contextOf(place);
  if (sealed.length > longestSealed(maxBytes, context)) {
    throw new RecordRefusal(refusalCodes.tooLarge);
  }
  const opened = await unseal(id => keys.key(id), context, sealed);
  if (opened.text === undefined) {
    throw new RecordRefusal(opened.refused === "key_missing" ? refusalCodes.keyMissing : refusalCodes.unreadable);
  }
  // A shorter key name leaves room for a longer text.
  if (Buffer.byteLength(opened.text) > maxBytes) {
    throw new RecordRefusal(refusalCodes.tooLarge);
  }
  return opened.text;
}
