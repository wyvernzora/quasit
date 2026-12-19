import { Ajv } from "ajv";

import type { JsonObject } from "@quasit/client";

import { ItemError } from "../nodes/Quasit/item-error.js";

import { json, object } from "./json.js";
import { convert, isZod, segment } from "./zod.js";

// Mirror the worker's supported draft-07 keywords so diagnostics identify the connected field.
const keywords = new Set([
  "type",
  "description",
  "title",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "enum",
  "const",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "minLength",
  "maxLength",
  "pattern",
  "minItems",
  "maxItems",
  "minProperties",
  "maxProperties",
]);

// Zod emits anyOf for constrained nullable fields. The worker accepts the equivalent
// nullable type, with null explicitly admitted by any enum or literal constraint.
function nullable(schema: JsonObject) {
  const options = schema.anyOf;
  if (!Array.isArray(options) || options.length !== 2) return;
  const base = options.find(entry => object(entry) && entry.type !== "null");
  if (!object(base) || typeof base.type !== "string" || !options.some(entry => object(entry) && entry.type === "null"))
    return;
  delete schema.anyOf;
  Object.assign(schema, base, { type: [base.type, "null"] });
  if (Array.isArray(schema.enum)) schema.enum.push(null);
  if ("const" in schema) {
    schema.enum = [schema.const, null];
    delete schema.const;
  }
}

export function inputSchema(name: string, source: unknown) {
  const invalid = (path: string): never => {
    throw new ItemError(`Unsupported input schema for tool "${name}" at /inputSchema${path}.`);
  };
  const native = isZod(source) ? source : undefined;
  function inspect(value: unknown, path: string, depth: number): void {
    if (!object(value) || depth > 12) return invalid(path);
    if (native) nullable(value as JsonObject);
    for (const [key, field] of Object.entries(value)) {
      const next = path + "/" + segment(key);
      if (!keywords.has(key)) return invalid(next);
      if (
        key === "type" &&
        Array.isArray(field) &&
        (field.length > 2 || (field.length === 2 && !field.includes("null")))
      )
        return invalid(next);
      if (key === "properties") {
        if (!object(field)) return invalid(next);
        for (const [prop, child] of Object.entries(field)) {
          if (prop === "__proto__") return invalid(next + "/__proto__");
          inspect(child, next + "/" + segment(prop), depth + 1);
        }
      } else if (key === "items" || (key === "additionalProperties" && typeof field !== "boolean")) {
        inspect(field, next, depth + 1);
      } else if (key === "pattern" && typeof field === "string") {
        try {
          RegExp(field, "u");
        } catch {
          return invalid(next);
        }
      }
    }
  }
  try {
    const schema = json(native ? convert(native, invalid) : source);
    if (!object(schema) || schema.type !== "object" || Buffer.byteLength(JSON.stringify(schema)) > 32768)
      return invalid("");
    inspect(schema, "", 0);
    const ajv = new Ajv({ strict: true, ownProperties: true });
    if (!ajv.validateSchema(schema)) return invalid(ajv.errors?.[0]?.instancePath ?? "");
    const validate = ajv.compile(schema);
    return {
      inputSchema: schema,
      accepts: (args: JsonObject) => validate(args) && (!native || native.safeParse(args).success),
    };
  } catch (error) {
    if (error instanceof ItemError) throw error;
    return invalid("");
  }
}
