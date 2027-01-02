import type { Json, JsonObject } from "@quasit/core";

import {
  annotationKeywords,
  draft2019TupleKeywords,
  droppedKeywords,
  shapingKeywords,
  subschemaKeywords,
  subschemaListKeywords,
  subschemaMapKeywords,
} from "./keywords.js";
import { isDroppedBound, listing, type Listing } from "./listing.js";

// What a closed object with no properties admits: only an empty object. The converter would write `{}`, which TypeScript
// reads as any value but null and undefined.
const emptyObjectType = "{ [k: string]: never }";
const isObject = (value: Json): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A comment never closes early, whatever text it quotes. */
export const inert = (text: string) => text.replaceAll("*/", "*\\/");

function rebase(ref: Json, base: string) {
  return typeof ref === "string" && ref.startsWith("#") ? base + ref.slice(1) : ref;
}

const isEmpty = (value: Json | undefined) => value === undefined || (isObject(value) && !Object.keys(value).length);

/** A closed object that can hold no property. */
const closedEmpty = (schema: JsonObject) =>
  schema.type === "object" &&
  schema.additionalProperties === false &&
  shapingKeywords.every(key => isEmpty(schema[key]));

function walkMap(key: string, value: JsonObject, base: string) {
  // A pattern appears only in a comment the converter writes.
  const name = (child: string) => (key === "patternProperties" ? inert(child) : child);
  const defines = key === "$defs" || key === "definitions";
  const walked = Object.entries(value).map(([childKey, child]) => [name(childKey), walk(child, base, defines)]);
  return Object.fromEntries(walked) as JsonObject;
}

function walkSubschemas(key: string, value: Json, base: string): Json {
  if (subschemaListKeywords.has(key) && Array.isArray(value)) {
    return value.map(child => walk(child, base));
  }
  if (subschemaMapKeywords.has(key) && isObject(value)) {
    return walkMap(key, value, base);
  }
  return subschemaKeywords.has(key) ? walk(value, base) : value;
}

function keptValue(key: string, value: Json, elements: Listing, base: string): Json {
  if (key === "minItems" && typeof value === "number") {
    return Math.min(value, elements.minItemsBound);
  }
  if (key === "$ref") {
    return rebase(value, base);
  }
  if (key === "description" && typeof value === "string") {
    return inert(value);
  }
  return walkSubschemas(key, value, base);
}

function keptEntry(given: string, value: Json, elements: Listing, base: string): [string, Json][] {
  // One that begins with `x-` is a vendor's own, which the engine reads past too.
  if (droppedKeywords.has(given) || given.startsWith("x-") || isDroppedBound(given, elements.listed)) {
    return [];
  }
  if (elements.tupled && given === "additionalItems") {
    return [];
  }
  const key = (elements.tupled ? draft2019TupleKeywords.get(given) : undefined) ?? given;
  return [[key, keptValue(key, value, elements, base)]];
}

function typeOverride(schema: JsonObject, entries: readonly [string, Json][], definition: boolean) {
  if (closedEmpty(schema)) {
    return emptyObjectType;
  }
  const admitsAny = !definition && entries.length > 0 && entries.every(([key]) => annotationKeywords.has(key));
  return admitsAny ? "unknown" : undefined;
}

function walk(schema: Json, base: string, definition = false): Json {
  if (!isObject(schema)) {
    return schema;
  }
  const elements = listing(schema);
  const kept = Object.entries(schema).flatMap(([given, value]) => keptEntry(given, value, elements, base));
  const open: [string, Json][] = elements.openTail ? [["additionalItems", true]] : [];
  const entries = [...kept, ...open];
  const type = typeOverride(schema, entries, definition);
  // `fromEntries` defines each key as an own property, so a key named `__proto__` stays data.
  return Object.fromEntries(type ? [...entries, ["tsType", type]] : entries);
}

/**
 * A schema made ready to sit at `properties/<key>` of one document with the other schemas of a task, named `title`:
 * its own references point into it there, and nothing in it names a type, adds text or points outside it.
 */
export function schemaPart(schema: JsonObject, key: string, title: string): JsonObject {
  return { ...(walk(schema, "#/properties/" + key) as JsonObject), title };
}
