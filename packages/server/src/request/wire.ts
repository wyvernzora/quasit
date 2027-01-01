import { wholeDocument } from "@quasit/api/internal";

import { validator } from "./validator.js";

/** Of the document with the operations that are not served yet. */
const ajv = validator(wholeDocument);

/** A reference to this component of the document. */
export const wireSchema = (component: string) => ({ $ref: `api#/components/schemas/${component}` });

/** A check of a value against a schema that can refer to the document. */
export const compileWire = <Value>(schema: object) => ajv.compile<Value>(schema);
