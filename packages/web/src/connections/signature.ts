/** How many objects and arrays deep a signature spells out; deeper ones read `{…}` and `…[]`. */
const depthShown = 3;

/** How many of an object's properties are drawn before `…`, and how long a whole signature is before it is cut. */
const propertiesShown = 8;
const lengthShown = 160;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A schema's `type` as written: one name, or several joined by `|`. */
function typeOf(schema: Record<string, unknown>) {
  const { type } = schema;
  if (typeof type === "string") {
    return type;
  }
  if (Array.isArray(type) && type.length > 0 && type.every(each => typeof each === "string")) {
    return type.join(" | ");
  }
  return undefined;
}

/**
 * A JSON Schema in brief, as the console's design writes a tool's input and output: an object's properties as
 * `{ name: type; other?: type }`, `?` marking one its `required` does not list, an array as its items' form followed by
 * `[]`, and any other schema as its `type`, or `{…}` without one. An object without properties is `{}` when it says it
 * has none and its `type` otherwise. Each property is read from the schema's own keys, so a property named `__proto__`
 * is listed like any other. A tool's own schema can be of any size, so the brief is bounded: three levels of objects
 * and arrays, eight properties of each, 160 characters in all, each cut marked `…`.
 */
export function signature(schema: unknown): string {
  const whole = brief(schema, 0);
  return whole.length > lengthShown ? whole.slice(0, lengthShown - 1) + "…" : whole;
}

function brief(schema: unknown, depth: number): string {
  if (!isObject(schema)) {
    return "{…}";
  }
  const { properties, required, items } = schema;
  if (isObject(properties)) {
    return objectBrief(Object.entries(properties), required, depth);
  }
  if (schema.type === "array" && isObject(items)) {
    return (depth >= depthShown ? "…" : brief(items, depth + 1)) + "[]";
  }
  return typeOf(schema) ?? "{…}";
}

/** An object's properties in brief, `?` marking one `required` does not list, cut at the depth and count shown. */
function objectBrief(entries: [string, unknown][], required: unknown, depth: number): string {
  if (entries.length === 0) {
    return "{}";
  }
  if (depth >= depthShown) {
    return "{…}";
  }
  const listed: unknown[] = Array.isArray(required) ? required : [];
  const fields = entries
    .slice(0, propertiesShown)
    .map(([name, property]) => name + (listed.includes(name) ? "" : "?") + ": " + brief(property, depth + 1));
  if (entries.length > propertiesShown) {
    fields.push("…");
  }
  return "{ " + fields.join("; ") + " }";
}
