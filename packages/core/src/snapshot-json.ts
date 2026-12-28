import { codes, QuasitError } from "./errors.js";
import type { JsonObject } from "./json.js";

function literal(value: unknown) {
  return Buffer.byteLength(JSON.stringify(value));
}

function isLiteral(value: unknown) {
  return typeof value === "string" || typeof value === "boolean" || Number.isFinite(value);
}

function assertPlain(value: object, keys: string[]) {
  if (Array.isArray(value)) {
    if (keys.length !== value.length) {
      throw new TypeError();
    }
    return;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError();
  }
}

/** Count compact JSON bytes without expanding repeated references. Null marks the active path. */
function measure(value: unknown, seen: Map<object, number | null>): number {
  if (value === null || isLiteral(value)) {
    return literal(value);
  }
  if (typeof value !== "object") {
    throw new TypeError();
  }
  const previous = seen.get(value);
  if (previous === null) {
    throw new TypeError();
  }
  if (previous !== undefined) {
    return previous;
  }
  seen.set(value, null);
  const keys = Object.keys(value);
  let bytes = 2 + Math.max(0, keys.length - 1);
  assertPlain(value, keys);
  if (Array.isArray(value)) {
    for (const child of value) {
      bytes += measure(child, seen);
    }
  } else {
    for (const [key, child] of Object.entries(value)) {
      bytes += literal(key) + 1 + measure(child, seen);
    }
  }
  seen.set(value, bytes);
  return bytes;
}

export function snapshotJson(value: JsonObject) {
  try {
    const data = structuredClone(value);
    return { data, bytes: measure(data, new Map()) };
  } catch {
    throw new QuasitError(codes.invalid, "Expected JSON data");
  }
}

export type Snapshot = ReturnType<typeof snapshotJson>;
