// Keywords whose values are subschemas, as the engine's foreign tier reads them. Everything else is data.
export const subschemaKeywords = new Set([
  ..."additionalItems additionalProperties contains contentSchema else if items not propertyNames then".split(" "),
]);
export const subschemaListKeywords = new Set(["allOf", "anyOf", "oneOf", "prefixItems", "items"]);
export const subschemaMapKeywords = new Set([
  "$defs",
  "definitions",
  "dependencies",
  "dependentSchemas",
  "patternProperties",
  "properties",
]);
// Keywords the converter reads to name a type or to emit text of its own. Names come only from the caller, and a
// schema's `$id` is a base the engine never resolves against.
export const droppedKeywords = new Set([
  ..."title $id id $schema $comment tsType tsExtends tsEnumNames examples default".split(" "),
]);
export const shapingKeywords = ["properties", "patternProperties", "allOf", "anyOf", "oneOf", "$ref", "if", "not"];
// Keywords that neither constrain a value nor shape its type: annotations, and definitions that only a `$ref` reads.
// A schema with at least one of them and no other keyword, once the dropped ones are gone, admits any JSON value, so it
// is typed `unknown`, where the converter would write `{ [k: string]: unknown }`. A schema with no keyword left the
// converter types `unknown` itself. A definition is left as it is: the converter merges a definition's `tsType` over
// the keywords of a schema that refers to it, so a `$ref` to one with a sibling `type` would become `unknown` too.
export const annotationKeywords = new Set([
  ..."description deprecated readOnly writeOnly $anchor $dynamicAnchor $defs definitions".split(" "),
]);
// The converter reads tuples as draft 2019-09 writes them, and a 2020-12 tuple's `items` as every element's schema.
export const draft2019TupleKeywords = new Map([
  ["prefixItems", "items"],
  ["items", "additionalItems"],
]);
