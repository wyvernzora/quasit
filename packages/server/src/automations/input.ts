import { type JsonObject, pinSchema, type TaskManifest } from "@quasit/core";

import { property } from "../triggers/source.js";

/**
 * A rule an enabled automation breaks: its error code, the JSON Pointer of what breaks it, and the rule at that path.
 */
export class AutomationProblem extends Error {
  constructor(
    readonly code: string,
    readonly path: string,
    rule: string,
  ) {
    super(rule + " at " + path);
  }
}

/**
 * The fixed input of an automation, once its task declares `items` in its input, the fixed input holds no `items`, and
 * the schema accepts it and requires nothing more.
 */
export function fixedInput(
  manifest: TaskManifest,
  automation: JsonObject,
  fail: (code: string, field: string, rule: string) => AutomationProblem,
) {
  if (property(manifest.input, "items") === undefined) {
    throw fail("input_without_items", "/task", "The input schema of the task declares no items property");
  }
  const input = (automation.input ?? {}) as JsonObject;
  if (Object.hasOwn(input, "items")) {
    throw fail("input_holds_items", "/input", "The fixed input holds items, which only the trigger supplies");
  }
  let schema = manifest.input;
  try {
    if (Object.keys(input).length) {
      schema = pinSchema(manifest.input, input).input;
    }
  } catch {
    throw fail("input_refused", "/input", "The input schema of the task refuses the fixed input");
  }
  const required = Array.isArray(schema.required) ? schema.required : [];
  if (required.some(key => key !== "items")) {
    throw fail("input_incomplete", "/input", "The input schema of the task requires a property the input does not fix");
  }
  return input;
}
