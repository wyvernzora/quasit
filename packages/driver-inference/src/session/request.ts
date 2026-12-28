import { codes, compileSchema, QuasitError } from "@quasit/core";

import type { Prompt, SessionOptions } from "../driver/contract.js";
import { type Limits, limitsFor } from "../driver/limits.js";

import { requirePrompt } from "./prompt.js";
import { snapshot } from "./tool-snapshot.js";

/**
 * Read a session request once and make every check that needs no provider, before the request waits for a slot.
 * The caller can edit its object meanwhile, and a request that can only fail should not hold a place in the queue.
 */
export function prepareSession(request: SessionOptions, ceilings: Limits) {
  const options = { ...request };
  if (
    options.instructions !== undefined &&
    (typeof options.instructions !== "string" || options.instructions.length > 32768)
  ) {
    throw new QuasitError(codes.invalid, "Expected instructions up to 32768 characters");
  }
  if (options.tools !== undefined && (!Array.isArray(options.tools) || options.tools.length > 64)) {
    throw new QuasitError(codes.invalid, "Expected an array of at most 64 tools");
  }
  const limits = limitsFor(options, ceilings);
  const tools = (options.tools ?? []).map(snapshot);
  if (new Set(tools.map(tool => tool.name)).size !== tools.length) {
    throw new QuasitError(codes.invalid, "Duplicate tool name");
  }
  return { options, tools, limits };
}

/** A direct run checks its prompt before it waits. The turn compiles the output schema again for its own use. */
export function preparePrompt({ prompt, outputSchema }: Prompt) {
  requirePrompt(prompt);
  if (outputSchema !== undefined) {
    compileSchema(outputSchema, "/outputSchema");
  }
}
