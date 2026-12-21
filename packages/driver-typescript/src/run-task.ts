import { codes, QuasitError, type Invocation, type JsonObject } from "@quasit/core";

import type { SandboxOptions, SandboxTool } from "./contract.js";
import { SandboxError } from "./error.js";
import { defaultTimeoutMs } from "./prepare.js";
import { runSandbox } from "./run.js";

const failures = {
  invalid: codes.invalid,
  bridge: codes.invalid,
  limit: codes.limit,
  execution: codes.internal,
  cpu: codes.limit,
  timeout: codes.timeout,
  cancelled: codes.cancelled,
} as const;

function failure(error: unknown) {
  if (error instanceof QuasitError) return error;
  if (error instanceof SandboxError) return new QuasitError(failures[error.code], error.message);
  return new QuasitError(codes.internal, "TypeScript execution failed");
}

export async function runTask(
  source: string,
  input: JsonObject,
  invocation: Invocation,
  ceilings: NonNullable<SandboxOptions["limits"]>,
  lifetime: AbortController,
): Promise<JsonObject> {
  const signal = AbortSignal.any([invocation.signal, lifetime.signal]);
  const timeoutMs = Math.min(ceilings.timeoutMs ?? defaultTimeoutMs, invocation.limits.timeoutMs);
  if (signal.aborted) throw new QuasitError(codes.cancelled, "Invocation cancelled");
  if (timeoutMs === 0) throw new QuasitError(codes.timeout, "TypeScript deadline expired");

  // A failed call rejects in the guest with its code. The caller's own end aborts `signal`, which stops the sandbox
  // before that rejection can reach the guest, so the task fails with it and cannot catch it.
  try {
    const bind = ({ name }: { name: string }): [string, SandboxTool] => [name, args => invocation.call(name, args)];
    const tools = Object.fromEntries(invocation.tools.map(bind));
    const output = await runSandbox({
      source,
      input,
      signal,
      tools,
      limits: { ...ceilings, timeoutMs },
    });
    if (!output || typeof output !== "object" || Array.isArray(output))
      throw new QuasitError(codes.invalid, "Expected a TypeScript task output object");
    return output;
  } catch (error) {
    throw failure(error);
  }
}
