import type { Json } from "@quasit/core";

import { RecordRefusal, refusalCodes } from "./refusal.js";

/** Fixed, and far from what the stack holds, so that a value taken once is taken after a restart too. */
const maxDepth = 1000;

// TypeScript's library does not have it yet.
const { rawJSON } = JSON as unknown as { rawJSON: (text: string) => unknown };

/** What `JSON.stringify` takes to write a negative zero as `-0`, which it alone writes as `0`. */
export const signedZero = (_key: string, value: unknown) => (Object.is(value, -0) ? rawJSON("-0") : value);

function spend(room: number, bytes: number) {
  if (bytes > room) {
    throw new RecordRefusal(refusalCodes.tooLarge);
  }
  return room - bytes;
}

/** Take the least bytes that the value's text can have from `room`, and answer what is left. */
function walk(value: Json, room: number, depth: number): number {
  if (typeof value === "string") {
    return spend(room, value.length + 2);
  }
  if (typeof value !== "object" || value === null) {
    return spend(room, String(value).length);
  }
  if (depth === maxDepth) {
    throw new RecordRefusal(refusalCodes.invalid, "nested too deeply");
  }
  if (Array.isArray(value)) {
    // A bracket, and a comma or the other bracket after each item.
    let left = spend(room, 1 + value.length);
    for (const item of value) {
      left = walk(item, left, depth + 1);
    }
    return left;
  }
  let left = spend(room, 1);
  for (const key of Object.keys(value)) {
    left = walk(value[key] as Json, spend(left, key.length + 4), depth + 1);
  }
  return left;
}

function write(value: Json, maxBytes: number): string | undefined {
  walk(value, maxBytes, 0);
  return JSON.stringify(value, signedZero);
}

/**
 * The text that `JSON.stringify` writes for a value, except that a negative zero is `-0`, so that every JSON value reads
 * back as it was. A value nested more than `maxDepth` deep is refused, and so is a text of more than `maxBytes` bytes of
 * UTF-8. The least that the text of a JSON value can take is counted before any of it is built. The ceiling bounds the
 * text, not the work done before a refusal.
 */
export function encodeJson(value: Json, maxBytes: number) {
  let text;
  try {
    text = write(value, maxBytes);
  } catch (error) {
    // The text is longer than the longest string, or the stack is exhausted, where a small value may be refused too.
    throw error instanceof RangeError ? new RecordRefusal(refusalCodes.tooLarge) : error;
  }
  if (text === undefined) {
    throw new RecordRefusal(refusalCodes.invalid, "no JSON text");
  }
  spend(maxBytes, Buffer.byteLength(text));
  return text;
}
