/**
 * A JSON value's canonical text, as the engine compares a pinned call's input: the order of keys does not count, and
 * numbers compare by value, as `JSON.stringify` writes them, `-0` as `0`.
 */
export function canonical(value: unknown): string {
  if (typeof value !== "object" || value === null) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map(canonical).join(",") + "]";
  }
  const object = value as Record<string, unknown>;
  const keys = Object.keys(object).sort();
  return "{" + keys.map(key => JSON.stringify(key) + ":" + canonical(object[key])).join(",") + "}";
}
