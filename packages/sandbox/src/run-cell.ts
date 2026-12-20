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

export async function runCell(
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

  function bind(name: string): SandboxTool {
    return async (args, active) => {
      try {
        return await invocation.call(name, args);
      } catch (error) {
        // Supervisor failures are terminal. Preserve the code outside QuickJS,
        // even when the guest catches or abandons its promise.
        if (!active.aborted) lifetime.abort(failure(error));
        throw error;
      }
    };
  }

  try {
    const tools = Object.fromEntries(invocation.tools.map(({ name }) => [name, bind(name)]));
    const output = await runSandbox({
      source,
      input,
      signal,
      tools,
      limits: { ...ceilings, timeoutMs },
    });
    if (!output || typeof output !== "object" || Array.isArray(output))
      throw new QuasitError(codes.invalid, "Expected a TypeScript cell output object");
    return output;
  } catch (error) {
    if (error instanceof SandboxError && error.code === "cancelled" && lifetime.signal.reason instanceof QuasitError)
      throw lifetime.signal.reason;
    throw failure(error);
  }
}
