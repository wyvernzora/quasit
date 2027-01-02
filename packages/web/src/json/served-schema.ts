export type Schema = Readonly<Record<string, unknown>>;

export const isSchema = (value: unknown): value is Schema =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The schema that a text holds, or none where it holds no object. */
export function schemaIn(text: string): Schema | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isSchema(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Keywords that hold schemas by name, so that no name in them is a keyword. */
const named = new Set(["$defs", "definitions", "dependencies", "dependentSchemas", "properties"]);

/** Keywords that hold values, which can look like a schema. */
const values = new Set(["const", "default", "enum", "examples"]);

/**
 * What the page leaves to the server: `format`, which that takes as a note and not as a rule, and patterns, since a slow
 * one of a foreign server would freeze the page.
 */
const unchecked = new Set(["format", "pattern", "patternProperties"]);

const isForeign = (key: string, value: unknown) =>
  key === "$ref" && typeof value === "string" && !value.startsWith("#");

function without(schema: unknown, dropped: ReadonlySet<string>): unknown {
  if (Array.isArray(schema)) {
    return schema.map(each => without(each, dropped));
  }
  if (!isSchema(schema)) {
    return schema;
  }
  // Without the patterns, nothing tells which names they would have taken.
  const hidden = "patternProperties" in schema ? ["additionalProperties", "unevaluatedProperties"] : [];
  const kept = Object.entries(schema).filter(([key]) => !hidden.includes(key));
  return Object.fromEntries(kept.flatMap(([key, value]) => keyword(key, value, dropped)));
}

/**
 * What is left of a keyword. A schema with fewer rules takes more, so where something was dropped, a rule on what a
 * schema refuses goes too, and of several schemas more than one can fit.
 */
function keyword(key: string, value: unknown, dropped: ReadonlySet<string>): [string, unknown][] {
  if (dropped.has(key) || isForeign(key, value)) {
    return [];
  }
  if (values.has(key)) {
    return [[key, value]];
  }
  const left =
    named.has(key) && isSchema(value)
      ? Object.fromEntries(Object.entries(value).map(([name, each]) => [name, without(each, dropped)]))
      : without(value, dropped);
  if (["if", "not", "oneOf"].includes(key) && JSON.stringify(left) !== JSON.stringify(value)) {
    return key === "oneOf" ? [["anyOf", left]] : [];
  }
  return [[key, left]];
}

/**
 * A copy of a schema as the page checks a text with it: draft-07 where it names no dialect, as the server reads it. What
 * is `partial` gives some of an object's values, so it can lack any. One that is nested too deep to be copied, which the
 * server refuses, tells nothing.
 */
export function servedSchema(schema: Schema, isPartial = false): Schema {
  const dropped = isPartial ? new Set([...unchecked, "required"]) : unchecked;
  try {
    return { $schema: "http://json-schema.org/draft-07/schema#", ...(without(schema, dropped) as Schema) };
  } catch {
    return {};
  }
}
