import { codes, QuasitError } from "./errors.js";
import type { JsonObject } from "./json.js";

/** A reference on the current path is cyclic. Shared, completed subtrees need only one pass. */
function check(value: unknown, seen: Map<object, "active" | "checked">): void {
  if (value === null || typeof value === "string" || typeof value === "boolean" || Number.isFinite(value)) return;
  if (typeof value !== "object" || seen.get(value) === "active") throw new TypeError();
  if (seen.has(value)) return;
  seen.set(value, "active");
  if (Array.isArray(value)) {
    // Structured clone preserves named properties that JSON serialization would silently omit.
    if (Object.keys(value).length !== value.length) throw new TypeError();
    for (const child of value) check(child, seen);
  } else {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new TypeError();
    for (const child of Object.values(value)) check(child, seen);
  }
  seen.set(value, "checked");
}

export function snapshotJson(value: JsonObject): JsonObject {
  try {
    const copy = structuredClone(value);
    check(copy, new Map());
    return copy;
  } catch {
    throw new QuasitError(codes.invalid, "Expected JSON data");
  }
}
