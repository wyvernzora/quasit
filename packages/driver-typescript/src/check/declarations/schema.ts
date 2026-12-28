import type { Json, JsonObject } from "@quasit/core";

// Keywords whose values are subschemas, as the engine's foreign tier reads them. Everything else is data.
const single = new Set([
  ..."additionalItems additionalProperties contains contentSchema else if items not propertyNames then".split(" "),
]);
const lists = new Set(["allOf", "anyOf", "oneOf", "prefixItems", "items"]);
const maps = new Set(["$defs", "definitions", "dependencies", "dependentSchemas", "patternProperties", "properties"]);
// Keywords the converter reads to name a type or to emit text of its own. Names come only from the caller, and a
// schema's `$id` is a base the engine never resolves against.
const dropped = new Set([..."title $id id $schema $comment tsType tsExtends tsEnumNames examples default".split(" ")]);
// What a closed object with no properties admits: only an empty object. The converter would write `{}`, which TypeScript
// reads as any value but null and undefined.
const nothing = "{ [k: string]: never }";
const shaped = ["properties", "patternProperties", "allOf", "anyOf", "oneOf", "$ref", "if", "not"];
// Keywords that neither constrain a value nor shape its type: annotations, and definitions that only a `$ref` reads.
// A schema with at least one of them and no other keyword, once the dropped ones are gone, admits any JSON value, so it
// is typed `unknown`, where the converter would write `{ [k: string]: unknown }`. A schema with no keyword left the
// converter types `unknown` itself. A definition is left as it is: the converter merges a definition's `tsType` over
// the keywords of a schema that refers to it, so a `$ref` to one with a sibling `type` would become `unknown` too.
const annotations = new Set([
  ..."description deprecated readOnly writeOnly $anchor $dynamicAnchor $defs definitions".split(" "),
]);

const isObject = (value: Json): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A comment never closes early, whatever text it quotes. */
export const inert = (text: string) => text.replaceAll("*/", "*\\/");

function rebase(ref: Json, base: string) {
  return typeof ref === "string" && ref.startsWith("#") ? base + ref.slice(1) : ref;
}

const empty = (value: Json | undefined) => value === undefined || (isObject(value) && !Object.keys(value).length);

/** A closed object that can hold no property. */
const closedEmpty = (schema: JsonObject) =>
  schema.type === "object" && schema.additionalProperties === false && shaped.every(key => empty(schema[key]));

// The converter reads tuples as draft 2019-09 writes them, and a 2020-12 tuple's `items` as every element's schema.
const tuple = new Map([
  ["prefixItems", "items"],
  ["items", "additionalItems"],
]);

// The converter would expand a length bound into a tuple of one element per item: a bound of millions from a 100-byte
// schema. Only a tuple's `minItems` is kept, which marks its listed elements at and past it as optional.
const bounds = (key: string, listed: boolean) => key === "maxItems" || (key === "minItems" && !listed);

function walk(schema: Json, base: string, definition = false): Json {
  if (!isObject(schema)) return schema;
  const tupled = Array.isArray(schema.prefixItems);
  const listing = tupled ? schema.prefixItems : schema.items;
  const listed = Array.isArray(listing);
  const rest = listed ? schema[tupled ? "items" : "additionalItems"] : undefined;
  // A closed tuple whose `minItems` is past its length admits nothing. The converter would give it an open tail, so the
  // bound is cut to the length: the type is the tuple of the listed elements, all required.
  const closedAt = listed && rest === false ? listing.length : Infinity;
  // A tuple that says nothing of its further elements admits any, where the converter would admit none.
  const open: [string, Json][] = listed && rest === undefined ? [["additionalItems", true]] : [];
  const kept = Object.entries(schema).flatMap(([given, value]): [string, Json][] => {
    if (dropped.has(given) || bounds(given, listed) || (tupled && given === "additionalItems")) return [];
    const key = (tupled ? tuple.get(given) : undefined) ?? given;
    if (key === "minItems" && typeof value === "number") return [[key, Math.min(value, closedAt)]];
    if (key === "$ref") return [[key, rebase(value, base)]];
    if (key === "description" && typeof value === "string") return [[key, inert(value)]];
    if (lists.has(key) && Array.isArray(value)) return [[key, value.map(child => walk(child, base))]];
    if (maps.has(key) && isObject(value)) {
      // A pattern appears only in a comment the converter writes.
      const name = (child: string) => (key === "patternProperties" ? inert(child) : child);
      const defines = key === "$defs" || key === "definitions";
      const walked = Object.entries(value).map(([k, child]) => [name(k), walk(child, base, defines)]);
      return [[key, Object.fromEntries(walked)]];
    }
    return [[key, single.has(key) ? walk(value, base) : value]];
  });
  const entries = [...kept, ...open];
  // `fromEntries` defines each key as an own property, so a key named `__proto__` stays data.
  const any = !definition && entries.length > 0 && entries.every(([key]) => annotations.has(key));
  const type = closedEmpty(schema) ? nothing : any ? "unknown" : undefined;
  return Object.fromEntries(type ? [...entries, ["tsType", type]] : entries);
}

/**
 * A schema made ready to sit at `properties/<key>` of one document with the other schemas of a task, named `title`:
 * its own references point into it there, and nothing in it names a type, adds text or points outside it.
 */
export function schemaPart(schema: JsonObject, key: string, title: string): JsonObject {
  return { ...(walk(schema, "#/properties/" + key) as JsonObject), title };
}
