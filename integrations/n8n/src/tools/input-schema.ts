import { compileSchema, QuasitError, type JsonObject } from "@quasit/client";

import { ItemError } from "../nodes/Quasit/item-error.js";

import { json, object } from "./json.js";
import { convert, isZod, segment } from "./zod.js";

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
  function normalize(value: unknown, path: string): void {
    if (!object(value)) return;
    nullable(value as JsonObject);
    const types = value.type;
    if (Array.isArray(types) && (types.length > 2 || (types.length === 2 && !types.includes("null"))))
      return invalid(path + "/type");
    if (object(value.properties)) {
      for (const [key, child] of Object.entries(value.properties))
        normalize(child, path + "/properties/" + segment(key));
    }
    normalize(value.items, path + "/items");
    normalize(value.additionalProperties, path + "/additionalProperties");
  }
  let schema: JsonObject;
  try {
    const converted = json(native ? convert(native, invalid) : source);
    if (!object(converted)) return invalid("");
    schema = converted;
    if (native) normalize(schema, "");
  } catch (error) {
    if (error instanceof ItemError) throw error;
    return invalid("");
  }

  // Only the local SDK compiler's configuration diagnostics are safe to surface.
  try {
    const validate = compileSchema(schema, "/inputSchema");
    return {
      inputSchema: schema,
      accepts: (args: JsonObject) => validate(args) && (!native || native.safeParse(args).success),
    };
  } catch (error) {
    if (error instanceof QuasitError)
      throw new ItemError(`Unsupported input schema for tool "${name}". ${error.message}`);
    return invalid("");
  }
}
