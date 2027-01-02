import type { Context } from "hono";

import { apiDocument } from "@quasit/api";

import { parametersOf as declaredBy, parametersSchema } from "../../request/schema.js";
import { type CheckedParameters, parameterValues } from "../../request/values.js";
import { compileWire, wireSchema } from "../../request/wire.js";
import type { BodyInput, BodyReader } from "../../saved/input/reader.js";

/** A request that does not have the form of its operation. It holds nothing of the request. */
export class FormRefusal extends Error {
  override name = "FormRefusal";

  constructor(
    readonly reason: "malformed" | "inexact_number",
    /** The part of the body at fault, as a JSON Pointer without a name of the client's choice. */
    readonly pointer = "",
  ) {
    super("The request does not have the form of its operation");
  }
}

/** The body as it came, which nothing has read. */
export const bodyInput = (c: Context): BodyInput => ({
  stream: c.req.raw.body ?? new Blob([]).stream(),
  signal: c.req.raw.signal,
  declaredBytes: Number(c.req.header("content-length") ?? 0),
  contentEncoding: c.req.header("content-encoding"),
});

/**
 * Reads a body and holds it to this component of the document, which never looks into what holds names of a client, and
 * to what else is said of it.
 */
export function bodyOf<Body>(component: string, also: object = {}) {
  const isBody = compileWire<Body>({ allOf: [wireSchema(component), also] });
  return async (reader: BodyReader, c: Context): Promise<Body> => {
    const value: unknown = await reader.read(bodyInput(c));
    if (!isBody(value)) {
      throw new FormRefusal("malformed", isBody.errors?.[0]?.instancePath);
    }
    return value;
  };
}

/** Holds the parameters of a request to what the document says of its operation, and answers those in one place. */
const parametersOf = (place: keyof CheckedParameters) => (operationId: string) => {
  const declared = declaredBy(apiDocument, operationId);
  const areParameters = compileWire(parametersSchema(declared));
  return (c: Context) => {
    const values = parameterValues(c, declared);
    if (!areParameters(values)) {
      throw new FormRefusal("malformed");
    }
    return values[place];
  };
};

export const queryOf = parametersOf("query");
export const pathOf = parametersOf("path");
