import type { ErrorObject } from "ajv/dist/2020.js";
import type { Context } from "hono";

import type { StartRunBody } from "@quasit/api";
import type { JsonObject, TestPlan } from "@quasit/core";

import { pointer } from "../request/test-plan.js";

/** The body of `POST /runs`, whose input and answers, which the API document leaves open, are JSON as any body is. */
export type RunRequest = Omit<StartRunBody, "input" | "test"> & {
  readonly input?: JsonObject;
  readonly test?: TestPlan;
};

/**
 * The member of a run's body that broke the API document's rule, as a JSON Pointer, for a fault in `test` or an
 * `overlay` without `test`. A body refused for anything else names none.
 */
export function runMember({ keyword, instancePath, propertyName, params }: ErrorObject) {
  if (keyword === "dependentRequired") {
    return pointer("overlay");
  }
  const [, , ...path] = instancePath.split("/");
  if (path[0] !== "test") {
    return undefined;
  }
  const { additionalProperty, missingProperty } = params as { additionalProperty?: string; missingProperty?: string };
  const key = propertyName ?? additionalProperty ?? missingProperty;
  return "/" + path.join("/") + (key === undefined ? "" : pointer(key));
}

/** Malformed UTF-8 is refused rather than read as replacement characters the client did not send. */
const utf8 = new TextDecoder("utf-8", { fatal: true });

/** The body as JSON, or undefined when it is not UTF-8 JSON. */
export async function jsonBody(c: Context) {
  try {
    return JSON.parse(utf8.decode(await c.req.arrayBuffer())) as unknown;
  } catch {
    return undefined;
  }
}
