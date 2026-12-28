import type { Field } from "./fields.js";

type Schema = Readonly<Record<string, unknown>>;

/** The keywords that make a property's values more than its control can hold. */
const combining = ["$ref", "allOf", "anyOf", "oneOf", "not", "if"];

const scalar = (value: unknown) => value === null || ["string", "number", "boolean"].includes(typeof value);

/** How a select names an enum's member: a string as itself, anything else as its JSON. */
export const optionLabel = (member: unknown) => (typeof member === "string" ? member : JSON.stringify(member));

export function kindOf(schema: Schema): Field["kind"] {
  if (combining.some(keyword => keyword in schema)) {
    return "raw";
  }
  if (Array.isArray(schema.enum)) {
    return schema.enum.length && schema.enum.every(scalar) ? "enum" : "raw";
  }
  if ("const" in schema) {
    return "raw";
  }
  if (schema.type === "string") {
    return "text";
  }
  if (schema.type === "boolean") {
    return "boolean";
  }
  return schema.type === "number" || schema.type === "integer" ? "number" : "raw";
}

export function helpOf(schema: Schema, kind: Field["kind"], options: readonly unknown[]) {
  if (typeof schema.description === "string" && schema.description !== "") {
    return schema.description;
  }
  if (kind === "enum") {
    return "One of " + options.map(optionLabel).join(", ");
  }
  const type = Array.isArray(schema.type)
    ? schema.type.join(" or ")
    : typeof schema.type === "string"
      ? schema.type
      : "";
  if (kind !== "raw") {
    return type;
  }
  if ("const" in schema) {
    return "Always " + JSON.stringify(schema.const) + ", as JSON";
  }
  return type === "" ? "Any value, as JSON" : type + ", as JSON";
}
