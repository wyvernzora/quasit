import { codes, QuasitError } from "../errors.js";
import type { HostTool } from "../invocation/interface.js";
import { failureCode } from "../engine/run-error.js";
import type { ToolBinding } from "../task/manifest.js";

import type { CallModes } from "./plan.js";

const anyObject = { type: "object" };

/** A tool bound without its source. Nothing can run it, so it is never live, and a call of it is answered or refused. */
export interface UnlistedTool extends HostTool {
  readonly unlisted: true;
  /** No binding expects a contract, so `with` is merged without a schema to check it against. */
  readonly untyped?: true;
}

function unlisted(name: string, expected: ToolBinding["expected"]): UnlistedTool {
  const { input, output } = expected ?? { input: anyObject, output: anyObject };
  return {
    contract: { name, description: "", input, output },
    unlisted: true,
    ...(expected ? { schemaTier: "foreign" as const } : { untyped: true as const }),
    execute: () => Promise.reject(new QuasitError(codes.unavailable, "Tool source unavailable")),
  };
}

/**
 * In a test run, a source that could not list its tools still gives the run every tool it binds from the source, so a
 * recorded run replays with the source away. Each takes the contract a binding expects of it, or one that accepts any
 * object in and out, and a call of it is answered or refused as the plan says, since none is live. When the plan makes
 * one of them live, which nothing can call, and when the run's time ran out, the source's failure stands.
 */
export function unlistedTools(
  error: unknown,
  needed: ReadonlyMap<string, ToolBinding["expected"]>,
  modes: CallModes | undefined,
) {
  if (!modes || failureCode(error) !== codes.unavailable || [...needed.keys()].some(modes.live)) {
    throw error;
  }
  return new Map([...needed].map(([name, expected]) => [name, unlisted(name, expected)]));
}
