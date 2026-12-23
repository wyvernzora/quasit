import { codes, QuasitError } from "./errors.js";
import type { HostTool } from "./invocation.js";
import { failureCode } from "./run-error.js";
import type { ToolBinding } from "./task.js";
import type { CallModes } from "./test-plan.js";

const anyObject = { type: "object" };

/** A tool bound without its source. Nothing can run it, so a live call of it fails like a source that is away. */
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
 * In a test run, a source that could not list its tools still gives the run every tool it needs from the source, when
 * each has an answer, so a recorded run replays with the source away. Each takes the contract a binding expects of it,
 * or one that accepts any object in and out. Otherwise, and when the run's time ran out, the source's failure stands.
 */
export function unlistedTools(
  error: unknown,
  needed: ReadonlyMap<string, ToolBinding["expected"]>,
  modes: CallModes | undefined,
) {
  if (!modes || failureCode(error) !== codes.unavailable || ![...needed.keys()].every(modes.answered)) throw error;
  return new Map([...needed].map(([name, expected]) => [name, unlisted(name, expected)]));
}
