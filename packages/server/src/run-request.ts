import type { Context } from "hono";

import type { JsonObject, TestPlan } from "@quasit/core";

import { isObject, testPlan } from "./test-plan-request.js";

/** What `POST /runs` accepts. */
export interface RunRequest {
  readonly task: string;
  readonly input: JsonObject;
  readonly test?: TestPlan;
}

/** The members a body may have. Any other is refused, as an unknown member always was. */
const members = new Set(["task", "input", "test"]);

/**
 * `{ task, input?, test? }`, or the refusal: a body of another shape is refused as a whole, and a malformed `test`
 * names the member that is wrong, as a JSON Pointer.
 */
export function runRequest(body: unknown): { request: RunRequest } | { member?: string } {
  if (!isObject(body) || Object.keys(body).some(key => !members.has(key))) return {};
  const { task, input = {}, test } = body;
  if (typeof task !== "string" || !isObject(input)) return {};
  if (test === undefined) return { request: { task, input } };
  const parsed = testPlan(test);
  return "plan" in parsed ? { request: { task, input, test: parsed.plan } } : parsed;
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
