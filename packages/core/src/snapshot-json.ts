import { codes, QuasitError } from "./errors.js";
import type { JsonObject } from "./json.js";

/** Reject values that JSON.stringify would silently drop or reinterpret. */
function check(value: unknown, parents: Set<object>): void {
  if (value === null || typeof value === "string" || typeof value === "boolean" || Number.isFinite(value)) return;
  if (typeof value !== "object" || parents.has(value)) throw new TypeError();
  parents.add(value);
  if (Array.isArray(value)) {
    for (const child of value) check(child, parents);
  } else {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new TypeError();
    for (const child of Object.values(value)) check(child, parents);
  }
  parents.delete(value);
}

export function snapshotJson(value: JsonObject): JsonObject {
  try {
    const copy = structuredClone(value);
    check(copy, new Set());
    return copy;
  } catch {
    throw new QuasitError(codes.invalid, "Expected JSON data");
  }
}
