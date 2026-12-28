import { Ajv, type ValidateFunction } from "ajv";

import type { Json, JsonObject } from "../json.js";

import { inspectSchema } from "./inspect.js";
import { invalid } from "./invalid.js";

/**
 * Compile a trusted tool or output schema under the supported draft-07 subset.
 * The validator checks the original value without coercion, defaults or property removal.
 *
 * @param basePath JSON Pointer to the schema within the request parameters.
 * @throws A QuasitError with codes.invalid for unsupported or oversized schemas.
 */
export function compileSchema(schema: Json, basePath = ""): ValidateFunction<JsonObject> {
  if (typeof schema !== "object" || schema === null || Array.isArray(schema) || schema.type !== "object") {
    throw invalid("Set " + basePath + "/type to object.");
  }
  if (Buffer.byteLength(JSON.stringify(schema)) > 32768) {
    throw invalid("Exceeded the 32 KiB schema limit.");
  }
  inspectSchema(schema, basePath);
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
