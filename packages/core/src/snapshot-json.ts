import { codes, QuasitError } from "./errors.js";
import type { Json, JsonObject } from "./json.js";

/** Counts the outermost object or array as one. Whatever encodes a value after core can rely on it. */
const maxNesting = 256;

/** The compact JSON bytes of a value and how many containers deep it nests. */
interface Size {
  readonly bytes: number;
  readonly nesting: number;
}

function literal(value: unknown) {
  return Buffer.byteLength(JSON.stringify(value));
}

function isLiteral(value: unknown) {
  return typeof value === "string" || typeof value === "boolean" || Number.isFinite(value);
}

/** The members of a plain object or array. A hole is an undefined member, which is not JSON data. */
function membersOf(value: object): [string | number, unknown][] {
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length) {
      throw new TypeError();
    }
    return Array.from(value.entries());
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError();
  }
  return Object.entries(value);
}

/** Marks a container on the active path. It fits nowhere, so a cycle is refused. */
const active: Size = { bytes: 0, nesting: Infinity };

/**
 * Count compact JSON bytes without expanding repeated references. A container's `depth` bounds the recursion, and a
 * repeated reference must fit at each of its places.
 */
function measure(value: unknown, seen: Map<object, Size>, depth: number): Size {
  if (value === null || isLiteral(value)) {
    return { bytes: literal(value), nesting: 0 };
  }
  if (typeof value !== "object") {
    throw new TypeError();
  }
  const previous = seen.get(value);
  if (depth - 1 + (previous?.nesting ?? 1) > maxNesting) {
    throw new TypeError();
  }
  if (previous) {
    return previous;
  }
  seen.set(value, active);
  const members = membersOf(value);
  let bytes = 2 + Math.max(0, members.length - 1);
  let nesting = 1;
  for (const [key, child] of members) {
    const size = measure(child, seen, depth + 1);
    bytes += size.bytes + (typeof key === "string" ? literal(key) + 1 : 0);
    nesting = Math.max(nesting, 1 + size.nesting);
  }
  const size = { bytes, nesting };
  seen.set(value, size);
  return size;
}

export function snapshotJson(value: JsonObject) {
  try {
    // The clone throws a RangeError when a value nests too deeply for its stack.
    const data = structuredClone(value);
    return { data, bytes: measure(data, new Map(), 1).bytes };
  } catch {
    throw new QuasitError(codes.invalid, "Expected JSON data");
  }
}

/**
 * A copy in which no two places hold one object, as in the value's JSON text, and every zero keeps its sign. It can take
 * as much room as that text, so measure the value first.
 */
export function copyTree(value: Json): Json {
  if (typeof value !== "object" || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(copyTree);
  }
  return Object.fromEntries(Object.entries(value).map(([key, member]) => [key, copyTree(member)]));
}

export type Snapshot = ReturnType<typeof snapshotJson>;
