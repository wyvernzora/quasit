import { invalid, pointer } from "./compile-schema.js";
import { checkReferences } from "./foreign-references.js";
import { linearUniqueness, vocabulary } from "./foreign-vocabulary.js";
import type { Json, JsonObject } from "./json.js";

// Keywords whose values are subschemas.
const single = new Set([
  "additionalItems",
  "additionalProperties",
  "contains",
  "contentSchema",
  "else",
  "if",
  "items",
  "not",
  "propertyNames",
  "then",
]);
const lists = new Set(["allOf", "anyOf", "oneOf", "prefixItems", "items"]);
const maps = new Set(["$defs", "definitions", "dependencies", "dependentSchemas", "patternProperties", "properties"]);
// Keywords whose keys are names. Ajv skips an own __proto__ key in them, which would drop its constraint.
const named = new Set([...maps, "dependentRequired"]);

function isObject(value: Json): value is Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function subschemas(key: string, value: Json): [string, Json][] {
  if (Array.isArray(value) && lists.has(key))
    return Array.from(value.entries(), ([index, child]) => [`/${String(index)}`, child]);
  if (isObject(value) && maps.has(key))
    return Object.entries(value).map(([name, child]) => [`/${pointer(name)}`, child]);
  return single.has(key) ? [["", value]] : [];
}

// Keep a message about a long keyword or property name within the usual bound.
function unsupported(what: string, at: string) {
  return invalid(`Unsupported ${what} at ${at.slice(0, 512)}`);
}

/**
 * Check the literal schema document before Ajv sees it. Each subschema is one level below the schema
 * containing it, whatever the keyword. Every keyword must belong to the dialect and every reference must
 * be a JSON Pointer to a subschema inspected here that does not lead back to itself.
 *
 * @param modern Whether the root `$schema` selected 2020-12 instead of draft-07.
 */
export function inspectForeignSchema(schema: JsonObject, path: string, modern: boolean) {
  const keywords = vocabulary(modern);
  const children = new Map<string, string[]>();
  const definitions = new Map<string, string[]>();
  const refs = new Map<string, Json>();

  function visit(value: Json, at: string, depth: number) {
    if (depth > 12) throw invalid("Exceeded 12 nested levels at " + path + at);
    const contained: string[] = [];
    const declared: string[] = [];
    children.set(at, contained);
    definitions.set(at, declared);
    // Boolean schemas are leaves.
    if (!isObject(value)) return;
    if (value.$ref !== undefined) refs.set(at, value.$ref);
    for (const [key, keyword] of Object.entries(value)) {
      const here = `${at}/${pointer(key)}`;
      if (!keywords.has(key) && !(key === "$schema" && at === "")) throw unsupported("keyword", path + here);
      if (key === "uniqueItems" && keyword === true && !linearUniqueness(value))
        throw unsupported("uniqueItems", path + here);
      if (named.has(key) && isObject(keyword) && Object.hasOwn(keyword, "__proto__"))
        throw unsupported("property", path + here + "/__proto__");
      for (const [suffix, child] of subschemas(key, keyword)) {
        // Other values, such as the property names a draft-07 dependency lists, are not subschemas.
        if (typeof child === "boolean" || isObject(child)) {
          // A definition applies only where a reference names it, so it is kept apart from what applies here.
          (key === "$defs" || key === "definitions" ? declared : contained).push(here + suffix);
          visit(child, here + suffix, depth + 1);
        }
      }
    }
  }

  visit(schema, "", 0);
  checkReferences(children, definitions, refs, path);
}
