import { Ajv2020 } from "ajv/dist/2020.js";

import type { ApiDocument } from "@quasit/api";

/**
 * The keys of an OpenAPI document outside its schemas, and the annotations OpenAPI adds to a schema, which the
 * validator holds without reading.
 */
const documentKeys = ["openapi", "info", "security", "tags", "paths", "components", "webhooks"];
const annotations = ["example", "xml", "externalDocs"];

/**
 * A validator over the document, which it holds as `api`. It reads a `discriminator`, so a value is checked by the one
 * schema of a `oneOf` that its tag names and a refusal gives that schema's rule, not the first schema's.
 */
export function validator(document: ApiDocument) {
  const ajv = new Ajv2020({ strict: true, discriminator: true });
  ajv.addVocabulary([...documentKeys, ...annotations]);
  return ajv.addSchema(document, "api");
}
