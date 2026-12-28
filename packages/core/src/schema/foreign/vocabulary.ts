import type { Json } from "../../json.js";

// Keywords both dialects define. `$defs` is also accepted in draft-07 as a container like `definitions`.
// Ajv's own extensions, such as `nullable` and `$async`, are absent, so they fail instead of weakening validation.
// `$id` is absent so that every reference is a JSON Pointer into the document, with no base URI to resolve.
const shared = [
  "$ref $comment $defs definitions",
  "title description default examples readOnly writeOnly contentMediaType contentEncoding format",
  "type enum const multipleOf maximum exclusiveMaximum minimum exclusiveMinimum maxLength minLength pattern",
  "items maxItems minItems uniqueItems contains maxProperties minProperties required",
  "properties patternProperties additionalProperties dependencies propertyNames",
  "if then else allOf anyOf oneOf not",
].join(" ");

// Dynamic and recursive references resolve at evaluation time, so they are left out of 2020-12.
// So are `unevaluatedItems` and `unevaluatedProperties`. After `contains`, Ajv counts every item as evaluated,
// and it looks up evaluated property names in an object that inherits names such as `constructor`.
// The 2020-12 meta-schema keeps `definitions` and `dependencies` for compatibility.
const draft07 = new Set([...shared.split(" "), "additionalItems"]);
const draft2020 = new Set([
  ...shared.split(" "),
  ..."prefixItems dependentSchemas dependentRequired maxContains minContains".split(" "),
  ..."contentSchema deprecated".split(" "),
]);

/** The keywords a foreign schema may use. `$schema` is allowed only at the root. */
export function vocabulary(modern: boolean): ReadonlySet<string> {
  return modern ? draft2020 : draft07;
}

const scalars = new Set(["string", "number", "integer", "boolean"]);

/**
 * Scalars are unique when no two are the same value, which a set decides in linear time. Other items
 * would need a comparison of each pair on the event loop.
 */
export function linearUniqueness(schema: Readonly<Record<string, Json>>) {
  const { items, prefixItems } = schema;
  if (prefixItems !== undefined || typeof items !== "object" || items === null || Array.isArray(items)) {
    return false;
  }
  const types = Array.isArray(items.type) ? items.type : [items.type];
  return types.length === 1 && typeof types[0] === "string" && scalars.has(types[0]);
}
