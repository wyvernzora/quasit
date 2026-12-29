import { Ajv2020, type ErrorObject, type ValidateFunction } from "ajv/dist/2020.js";
import type { Context, MiddlewareHandler } from "hono";

import { type ApiDocument, apiDocument } from "@quasit/api";

import { jsonBody } from "../runs/request.js";

import { declaredNames } from "./declared-names.js";
import { refusal, type Refused } from "./refusal.js";
import { bodySchema, find, parametersSchema } from "./schema.js";
import { parameterValues } from "./values.js";

/**
 * The keys of an OpenAPI document outside its schemas, and the annotations OpenAPI adds to a schema, which the
 * validator holds without reading.
 */
const documentKeys = ["openapi", "info", "security", "tags", "paths", "components", "webhooks"];
const annotations = ["example", "xml", "externalDocs"];

/** The request's JSON body, absent when it has none and `null` when it is not JSON, which a schema may allow. */
async function bodyOf(c: Context) {
  if ((await c.req.arrayBuffer()).byteLength === 0) {
    return {};
  }
  return { body: (await jsonBody(c)) ?? null };
}

/**
 * A validator over the document, which it holds as `api`. It reads a `discriminator`, so a value is checked by the one
 * schema of a `oneOf` that its tag names and a refusal gives that schema's rule, not the first schema's.
 */
function validator(document: ApiDocument) {
  const ajv = new Ajv2020({ strict: true, discriminator: true });
  ajv.addVocabulary([...documentKeys, ...annotations]);
  return ajv.addSchema(document, "api");
}

/** Each middleware `checked` made, with the operation it checks, so a test can see that a route is held. */
const held = new WeakMap<MiddlewareHandler, string>();

/** The operation a middleware made by `checked` checks requests against, or undefined for any other handler. */
export function checkedOperation(handler: unknown) {
  return typeof handler === "function" ? held.get(handler as MiddlewareHandler) : undefined;
}

type MemberAt = (error: ErrorObject) => string | undefined;

function refusedAnswer(c: Context, { message, error }: Refused, memberAt?: MemberAt) {
  const member = error && memberAt?.(error);
  return c.json({ code: "invalid", ...(message && { message }), ...(member !== undefined && { member }) }, 400);
}

/**
 * `checked(operationId)` makes a middleware that checks a request's path and query parameters and its JSON body
 * against what the document declares for that operation, and answers `400 { code: "invalid", message }` when they
 * break it. A request it lets through carries its parameters, each read as its schema's type, for
 * `checkedParameters`. What a schema cannot say stays in the route. With `refused`, each refusal's message is also
 * given to it, so a route can log the refusals it would have logged itself. With `memberAt`, the answer carries the
 * `member` it finds for the error. The schemas are compiled when a route asks for its middleware, so an unknown
 * operation fails start-up, and once per operation.
 */
export function requestChecks(document: ApiDocument) {
  const ajv = validator(document);
  const names = declaredNames(document);
  const compiled = new Map<string, { parts: ValidateFunction; body: ValidateFunction | undefined }>();
  return (operationId: string, refused?: (message: string) => void, memberAt?: MemberAt): MiddlewareHandler => {
    const found = find(document, operationId);
    const body = bodySchema(found);
    const validate = compiled.get(operationId) ?? {
      parts: ajv.compile(parametersSchema(found)),
      body: body && ajv.compile(body),
    };
    compiled.set(operationId, validate);
    const middleware: MiddlewareHandler = async (c, next) => {
      const parameters = parameterValues(c, found);
      const fault =
        refusal(validate.parts, parameters, names) ?? (validate.body && refusal(validate.body, await bodyOf(c), names));
      if (fault === undefined) {
        c.set("checkedParameters", parameters);
        return next();
      }
      refused?.(fault.message);
      return refusedAnswer(c, fault, memberAt);
    };
    held.set(middleware, operationId);
    return middleware;
  };
}

/** Checks requests against the API document the server serves. */
export const checked = requestChecks(apiDocument);
