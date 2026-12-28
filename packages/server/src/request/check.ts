import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";
import type { Context, MiddlewareHandler } from "hono";

import { type ApiDocument, apiDocument } from "@quasit/api";

import { jsonBody } from "../runs/request.js";

import { bodySchema, declaredNames, find, parametersSchema } from "./schema.js";
import { parameterValues } from "./values.js";

/**
 * The keys of an OpenAPI document outside its schemas, and the annotations OpenAPI adds to a schema, which the
 * validator holds without reading.
 */
const documentKeys = ["openapi", "info", "security", "tags", "paths", "components", "webhooks"];
const annotations = ["example", "xml", "externalDocs"];

/**
 * Where a value failed, up to the first segment that is neither a name the document declares nor an array's index:
 * that one is a key the request chose, such as a secret's name, and is not repeated.
 */
function named(instancePath: string, value: unknown, names: ReadonlySet<string>) {
  const kept: string[] = [];
  let node = value;
  for (const segment of instancePath.split("/").slice(1)) {
    const key = segment.replaceAll("~1", "/").replaceAll("~0", "~");
    if (Array.isArray(node) ? !/^\d+$/.test(key) : kept.length > 0 && !names.has(key)) break;
    kept.push(segment);
    node = (node as Record<string, unknown>)[key];
  }
  return kept.join("/");
}

/**
 * The refusal of a value the validator does not accept, or undefined when it accepts it: where the value failed and
 * the rule it broke, as Ajv words the rule. Ajv's own message quotes the schema's limits and names, never the value;
 * `params`, which holds an unknown key, is never read.
 */
function refusal(validate: ValidateFunction, value: unknown, names: ReadonlySet<string>) {
  if (validate(value)) return undefined;
  const [error] = validate.errors ?? [];
  return error
    ? [named(error.instancePath, value, names), error.message ?? error.keyword].filter(Boolean).join(" ")
    : "";
}

/** The request's JSON body, absent when it has none and `null` when it is not JSON, which a schema may allow. */
async function bodyOf(c: Context) {
  if ((await c.req.arrayBuffer()).byteLength === 0) return {};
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

/**
 * `checked(operationId)` makes a middleware that checks a request's path and query parameters and its JSON body
 * against what the document declares for that operation, and answers `400 { code: "invalid", message }` when they
 * break it. A request it lets through carries its parameters, each read as its schema's type, for
 * `checkedParameters`. What a schema cannot say stays in the route. With `refused`, each refusal's message is also
 * given to it, so a route can log the refusals it would have logged itself. The schemas are compiled when a route asks
 * for its middleware, so an unknown operation fails start-up, and once per operation.
 */
export function requestChecks(document: ApiDocument) {
  const ajv = validator(document);
  const names = declaredNames(document);
  const compiled = new Map<string, { parts: ValidateFunction; body: ValidateFunction | undefined }>();
  return (operationId: string, refused?: (message: string) => void): MiddlewareHandler => {
    const found = find(document, operationId);
    const body = bodySchema(found);
    const validate = compiled.get(operationId) ?? {
      parts: ajv.compile(parametersSchema(found)),
      body: body && ajv.compile(body),
    };
    compiled.set(operationId, validate);
    const middleware: MiddlewareHandler = async (c, next) => {
      const parameters = parameterValues(c, found);
      const message =
        refusal(validate.parts, parameters, names) ?? (validate.body && refusal(validate.body, await bodyOf(c), names));
      if (message === undefined) {
        c.set("checkedParameters", parameters);
        return next();
      }
      refused?.(message);
      return c.json({ code: "invalid", ...(message && { message }) }, 400);
    };
    held.set(middleware, operationId);
    return middleware;
  };
}

/** Checks requests against the API document the server serves. */
export const checked = requestChecks(apiDocument);
