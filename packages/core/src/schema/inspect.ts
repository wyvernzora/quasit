import { codes, QuasitError } from "../errors.js";
import type { Json } from "../json.js";

import { invalid, pointer } from "./invalid.js";

// Tool and output schemas are trusted automation configuration.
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

// Check native syntax in Ajv's Unicode mode while the request path is still available.
function validPattern(value: Json) {
  if (typeof value !== "string") {
    return false;
  }
  try {
    RegExp(value, "u");
    return true;
  } catch {
    return false;
  }
}

export function inspectSchema(schema: Json, path: string, depth = 0) {
  if (depth > 12) {
    throw invalid("Exceeded 12 nested levels at " + path);
  }
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    throw invalid("Expected a schema object at " + path);
  }
  for (const [key, value] of Object.entries(schema)) {
    inspectKeyword(key, value, path, depth);
  }
}

function inspectKeyword(key: string, value: Json, path: string, depth: number) {
  if (!keywords.has(key)) {
    throw invalid("Unsupported keyword at " + path + "/" + pointer(key));
  }
  if (key === "pattern" && !validPattern(value)) {
    throw new QuasitError(codes.invalid, `Invalid pattern at ${path}/pattern`);
  }
  if (key === "properties") {
    inspectProperties(value, path, depth);
  } else if (key === "items" || (key === "additionalProperties" && typeof value !== "boolean")) {
    inspectSchema(value, `${path}/${key}`, depth + 1);
  }
}

function inspectProperties(value: Json, path: string, depth: number) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw invalid("Invalid properties at " + path + "/properties");
  }
  for (const [name, child] of Object.entries(value)) {
    if (name === "__proto__") {
      throw invalid("Unsupported property at " + path + "/properties/__proto__");
    }
    const segment = pointer(name);
    inspectSchema(child, `${path}/properties/${segment}`, depth + 1);
  }
}
