import { Ajv, type Options, type SchemaObject, type ValidateFunction } from "ajv";
import { Ajv2020 } from "ajv/dist/2020.js";

import { invalid } from "../invalid.js";
import type { Json, JsonObject } from "../../json.js";

import { jsonKeywords } from "./keywords.js";
import { inspectForeignSchema, withoutRemarks } from "./inspect.js";

const options: Options = {
  // Reject unknown and ignored keywords instead of dropping them. Skip lint-style checks
  // such as union types or undeclared required properties, which are valid JSON Schema.
  strict: false,
  strictSchema: true,
  allowMatchingProperties: true,
  allowUnionTypes: true,
  // Formats are annotations. Asserting them would need another dependency and
  // would still have to reject or ignore each server's custom formats.
  validateFormats: false,
  ownProperties: true,
  coerceTypes: false,
  useDefaults: false,
  removeAdditional: false,
};

// The draft-07 meta-schema names its container `definitions`. This tier accepts `$defs` there too,
// so the copy that checks a schema applies the same rule to it. Otherwise its entries would go unchecked.
function draft07Meta(ajv: Ajv) {
  const original = ajv.getSchema("http://json-schema.org/draft-07/schema")?.schema as SchemaObject;
  const properties = original.properties as Record<string, unknown>;
  return ajv.compile({
    ...original,
    $id: "quasit:draft-07",
    properties: { ...properties, $defs: properties.definitions },
  });
}

// Shared instances only check schemas against their meta-schema and never retain them. A schema is JSON
// like any other value, so they compare its values with the same keywords as the validators they check.
// `problem` says what is wrong with a schema according to its meta-schema, if anything.
const meta07 = new Ajv(options);
const meta2020 = new Ajv2020(options);
[meta07, meta2020].forEach(jsonKeywords);
const check07 = draft07Meta(meta07);
const draft07 = {
  problem: (schema: JsonObject, path: string) =>
    check07(schema) ? undefined : meta07.errorsText(check07.errors, { dataVar: path }),
  create: (extra: Options) => jsonKeywords(new Ajv({ ...options, ...extra })),
};
const draft2020 = {
  problem: (schema: JsonObject, path: string) =>
    meta2020.validateSchema(schema) ? undefined : meta2020.errorsText(meta2020.errors, { dataVar: path }),
  create: (extra: Options) => jsonKeywords(new Ajv2020({ ...options, ...extra })),
};
const dialects = new Map<string, typeof draft07 | typeof draft2020>([
  ["http://json-schema.org/draft-07/schema", draft07],
  ["https://json-schema.org/draft/2020-12/schema", draft2020],
]);

function dialect(schema: JsonObject, basePath: string) {
  const { $schema = "http://json-schema.org/draft-07/schema" } = schema;
  const found = typeof $schema === "string" && dialects.get($schema.replace(/#$/, ""));
  if (!found) {
    throw invalid("Unsupported $schema at " + basePath + "/$schema");
  }
  return found;
}

/**
 * Compile a schema published by a third-party server. Draft-07 is the default and
 * `$schema` can select 2020-12. The validator checks the original value without
 * coercion, defaults or property removal.
 *
 * References resolve only to subschemas of the same document. Nothing is fetched. Dynamic references,
 * keywords outside the dialect and references that expand too far are rejected. A keyword that begins with
 * `x-` is a remark and checks nothing.
 *
 * @param basePath JSON Pointer to the schema within the request parameters.
 * @throws A QuasitError with codes.invalid for unsupported, oversized or unresolvable schemas.
 */
export function compileForeignSchema(given: Json, basePath = ""): ValidateFunction<JsonObject> {
  if (typeof given !== "object" || given === null || Array.isArray(given) || given.type !== "object") {
    throw invalid("Set " + basePath + "/type to object.");
  }
  if (Buffer.byteLength(JSON.stringify(given)) > 32768) {
    throw invalid("Exceeded the 32 KiB schema limit.");
  }
  const schema = withoutRemarks(given);
  const found = dialect(schema, basePath);
  const { problem, create } = found;
  inspectForeignSchema(schema, basePath, found === draft2020);
  try {
    const wrong = problem(schema, basePath);
    if (wrong) {
      throw new Error(wrong);
    }
    // Without meta-schemas, a reference to a well-known URI cannot resolve outside the document.
    return create({ meta: false, validateSchema: false }).compile<JsonObject>(schema);
  } catch (error) {
    throw invalid(error instanceof Error ? error.message.slice(0, 512) : "Invalid schema constraints.");
  }
}
