import { Ajv, type ValidateFunction } from "ajv";

import { codes, QuasitError } from "../errors.js";
import type { Json, JsonObject } from "../json.js";

// Tool and output schemas are trusted workflow configuration.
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
export function invalid(reason: string) {
  return new QuasitError(codes.invalid, "Expected a supported object-root JSON Schema. " + reason);
}

export function pointer(key: string) {
  return key.replaceAll("~", "~0").replaceAll("/", "~1");
}

// Check native syntax in Ajv's Unicode mode while the request path is still available.
function validPattern(value: Json) {
  if (typeof value !== "string") return false;
  try {
    RegExp(value, "u");
    return true;
  } catch {
    return false;
  }
}

function inspect(schema: Json, path: string, depth = 0) {
  if (depth > 12) throw invalid("Exceeded 12 nested levels at " + path);
  if (!schema || typeof schema !== "object" || Array.isArray(schema))
    throw invalid("Expected a schema object at " + path);
  for (const [key, value] of Object.entries(schema)) {
    if (!keywords.has(key)) throw invalid("Unsupported keyword at " + path + "/" + pointer(key));
    if (key === "pattern" && !validPattern(value))
      throw new QuasitError(codes.invalid, `Invalid pattern at ${path}/pattern`);
    if (key === "properties") {
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw invalid("Invalid properties at " + path + "/properties");
      for (const [name, child] of Object.entries(value)) {
        if (name === "__proto__") throw invalid("Unsupported property at " + path + "/properties/__proto__");
        const segment = pointer(name);
        inspect(child, `${path}/properties/${segment}`, depth + 1);
      }
    } else if (key === "items" || (key === "additionalProperties" && typeof value !== "boolean")) {
      inspect(value, `${path}/${key}`, depth + 1);
    }
  }
}

/**
 * Compile a trusted tool or output schema under the supported draft-07 subset.
 * The validator checks the original value without coercion, defaults or property removal.
 *
 * @param basePath JSON Pointer to the schema within the request parameters.
 * @throws A QuasitError with codes.invalid for unsupported or oversized schemas.
 */
export function compileSchema(schema: Json, basePath = ""): ValidateFunction<JsonObject> {
  if (typeof schema !== "object" || schema === null || Array.isArray(schema) || schema.type !== "object")
    throw invalid("Set " + basePath + "/type to object.");
  if (Buffer.byteLength(JSON.stringify(schema)) > 32768) throw invalid("Exceeded the 32 KiB schema limit.");
  inspect(schema, basePath);
  try {
    // A per-schema compiler avoids retaining arbitrary job schemas in a global cache.
    return new Ajv({
      strict: true,
      ownProperties: true,
      coerceTypes: false,
      useDefaults: false,
      removeAdditional: false,
    }).compile<JsonObject>(schema);
  } catch (error) {
    throw invalid(error instanceof Error ? error.message.slice(0, 512) : "Invalid schema constraints.");
  }
}
