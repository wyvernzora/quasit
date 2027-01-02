import { apiDocument } from "@quasit/api";

import { distinct } from "../durable/frames/parts.js";

import { validator } from "./validator.js";

/** Of the document. A schema beside it can say `distinct`. */
const ajv = validator(apiDocument).addKeyword(distinct);

/** A reference to this component of the document. */
export const wireSchema = (component: string) => ({ $ref: `api#/components/schemas/${component}` });

/** A check of a value against a schema that can refer to the document. */
export const compileWire = <Value>(schema: object) => ajv.compile<Value>(schema);
