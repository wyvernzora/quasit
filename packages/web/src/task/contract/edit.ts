import { contractOf, schemaProblem, type SchemaKey, schemaKeys, type Schemas } from "../../manifest/contract.js";
import type { Edited } from "../../manifest/document.js";

import { boxError } from "./words.js";

/** What was typed into a box, and what the file has there with it: another schema there drops a text without an error. */
export interface Typed {
  readonly text: string;
  readonly schema: string;
  readonly error?: string;
}

/** Write a schema into the file, and answer with the file's text or why it could not be. */
export type Write = (key: SchemaKey, text: string) => Edited;

/** The schemas in a file's text, when it is one whose schemas can be changed here. */
function schemasIn(text: string): Schemas | undefined {
  const contract = contractOf(text);
  return typeof contract === "object" && "schemas" in contract ? contract.schemas : undefined;
}

/** Take `text` typed into the box of `key`, over a file that has `schema` there: write it once it is a YAML mapping. */
export function typeInto(key: SchemaKey, text: string, schema: string, write: Write): Typed {
  const problem = schemaProblem(text);
  if (problem !== undefined) {
    return { text, schema, error: boxError(problem) };
  }
  const written = write(key, text);
  return "refusal" in written
    ? { text, schema, error: "Error: " + written.refusal + " Nothing is saved until it can." }
    : { text, schema: schemasIn(written.text)?.[key] ?? text };
}

/** What a box shows: what was typed while it is in error or the file has the schema it gave, else the file's. */
export const shownIn = (typed: Typed | undefined, schema: string): Typed =>
  typed !== undefined && (typed.error !== undefined || typed.schema === schema) ? typed : { text: schema, schema };

/** The rows of boxes side by side: one more than the longest text has lines, up to a height a page still holds. */
export const rowsFor = (...texts: readonly string[]) =>
  Math.min(28, Math.max(...texts.map(text => text.split("\n").length)) + 1);

/** Whether the contract in `text` is another than Published's: its schemas or, unless both files have some to read, the files. */
export function isChanged(text: string | null, published: string | undefined) {
  const schemas = schemasIn(text ?? "");
  const before = schemasIn(published ?? "");
  return schemas && before ? schemaKeys.some(key => schemas[key] !== before[key]) : text !== published;
}
