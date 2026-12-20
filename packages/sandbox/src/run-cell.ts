import { codes, QuasitError, type Invocation, type JsonObject } from "@quasit/core";

import type { SandboxOptions, SandboxTool } from "./contract.js";
import { SandboxError } from "./error.js";
import { defaultTimeoutMs, serialize } from "./prepare.js";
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
  const { limits } = invocation;
  const signal = AbortSignal.any([invocation.signal, lifetime.signal]);
  const timeoutMs = Math.min(ceilings.timeoutMs ?? defaultTimeoutMs, limits.timeoutMs);
  if (signal.aborted) throw new QuasitError(codes.cancelled, "Invocation cancelled");
  if (timeoutMs === 0) throw new QuasitError(codes.timeout, "TypeScript deadline expired");

  let bytes = limits.maxBytes;
  let calls = limits.maxToolCalls;
  let pending = 0;
  function charge(value: JsonObject) {
    bytes -= Buffer.byteLength(serialize(value));
    if (bytes < 0) throw new QuasitError(codes.limit, "TypeScript byte limit exceeded");
    return value;
  }

  function bind(name: string): SandboxTool {
    return async (args, active) => {
      pending++;
      try {
        if (calls <= 0 || limits.maxDepth === 0) throw new QuasitError(codes.limit, "TypeScript call limit exceeded");
        if (pending > limits.maxConcurrency) throw new QuasitError(codes.busy, "TypeScript concurrency exhausted");
        calls--;
        const reply = await invocation.call(name, charge(args));
        return active.aborted ? null : charge(reply);
      } catch (error) {
        // Supervisor failures are terminal. Preserve the code outside QuickJS,
        // even when the guest catches or abandons its promise.
        if (!active.aborted) lifetime.abort(failure(error));
        throw error;
      } finally {
        pending--;
      }
    };
  }

  try {
    const tools = Object.fromEntries(invocation.tools.map(({ name }) => [name, bind(name)]));
    const output = await runSandbox({
      source,
      input: charge(input),
      signal,
      tools,
      limits: { ...ceilings, timeoutMs },
    });
    if (!output || typeof output !== "object" || Array.isArray(output))
      throw new QuasitError(codes.invalid, "Expected a TypeScript cell output object");
    return charge(output);
  } catch (error) {
    if (error instanceof SandboxError && error.code === "cancelled" && lifetime.signal.reason instanceof QuasitError)
      throw lifetime.signal.reason;
    throw failure(error);
  }
}
