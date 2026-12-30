import type { Json, JsonObject } from "@quasit/core";

/** What the innermost container holds, so that a test can look for it in an error. */
export const buried = "BURIED";

/** `levels` containers in one another, the outermost first, which `wrap` puts around each inner value. */
export function nest(levels: number, wrap: (inner: Json, level: number) => Json): Json {
  let value: Json = buried;
  for (let level = levels; level > 0; level--) {
    value = wrap(value, level);
  }
  return value;
}

/** Objects in one another, `levels` deep. */
export const objects = (levels: number) => nest(levels, inner => ({ a: inner })) as JsonObject;

/** An object whose two members are one object, and so on `levels` deep, so that each level doubles its text. */
export function doubled(levels: number): JsonObject {
  let value: JsonObject = {};
  for (let level = 0; level < levels; level++) {
    value = { a: value, b: value };
  }
  return value;
}
