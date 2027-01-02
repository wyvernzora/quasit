/**
 * The fields of a form made from a JSON schema, for the fixed input and the poll settings of an automation.
 */
import { isSchema, type Schema } from "../json/served-schema.js";

import { helpOf, kindOf } from "./field-kind.js";
import { own } from "./values.js";

export const propertiesOf = (schema: unknown): Schema => {
  const properties = isSchema(schema) ? schema.properties : undefined;
  return isSchema(properties) ? properties : {};
};

/** The schema of one property. A task's schema has no reference that would need the rest of it. */
export function propertySchema(schema: Schema | undefined, name: string): Schema | undefined {
  const property = own(propertiesOf(schema), name);
  return isSchema(property) ? property : undefined;
}

/** The top-level keywords the server's check of a fixed input does not take, so a schema with one takes none. */
const refusing = [
  "$ref",
  "const",
  "enum",
  "allOf",
  "anyOf",
  "oneOf",
  "not",
  "if",
  "then",
  "else",
  "dependencies",
  "dependentRequired",
  "dependentSchemas",
  "patternProperties",
  "propertyNames",
  "minProperties",
  "maxProperties",
];

/**
 * A field of a form made from a schema, drawn as a control only when the control can hold every value the property
 * allows and give it back with its type: a select of an `enum` of scalars, which gives back the enum's own members, a
 * number, a checkbox or a plain text. Any other property is `raw`, a JSON text.
 */
export interface Field {
  readonly name: string;
  readonly kind: "enum" | "number" | "boolean" | "text" | "raw";
  /** An enum's members, in the schema's order. */
  readonly options: readonly unknown[];
  readonly optional: boolean;
  /** The property's description, its choices, or its type. */
  readonly help: string;
}

function fieldOf(name: string, property: unknown, required: readonly unknown[]): Field {
  const schema = isSchema(property) ? property : {};
  const kind = kindOf(schema);
  const options = kind === "enum" && Array.isArray(schema.enum) ? schema.enum : [];
  return { name, kind, options, optional: !required.includes(name), help: helpOf(schema, kind, options) };
}

/**
 * The fields of a form made from an object schema, one per property but those `leave` names, in the schema's order,
 * or `undefined` when the object as a whole is a JSON text: for a schema with a top-level keyword the server's check
 * does not take, one that is not of an object, one that allows properties it does not name, as JSON Schema does
 * when `additionalProperties` is left out, or a `stored` value with a property the fields would not show.
 */
export function fieldsOf(
  schema: unknown,
  stored: Readonly<Record<string, unknown>> | undefined,
  leave: readonly string[] = [],
): Field[] | undefined {
  if (!isSchema(schema) || refusing.some(keyword => keyword in schema)) {
    return undefined;
  }
  if (schema.type !== undefined && schema.type !== "object") {
    return undefined;
  }
  if (schema.additionalProperties !== false) {
    return undefined;
  }
  const properties = Object.entries(propertiesOf(schema)).filter(([name]) => !leave.includes(name));
  if (Object.keys(stored ?? {}).some(key => !properties.some(([name]) => name === key))) {
    return undefined;
  }
  const required = Array.isArray(schema.required) ? schema.required : [];
  return properties.map(([name, property]) => fieldOf(name, property, required));
}
