import { codes, QuasitError, type Invocation, type JsonObject } from "@quasit/core";

import type { SandboxOptions, SandboxTool } from "../sandbox/options.js";
import { SandboxError } from "../sandbox/error.js";
import { maxBytes } from "../sandbox/messages.js";
import { nonnegativeCap, defaultTimeoutMs } from "../sandbox/prepare.js";
import { runSandbox } from "../sandbox/run.js";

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
  const remaining = invocation.limits;
  const timeoutMs = Math.min(ceilings.timeoutMs ?? defaultTimeoutMs, remaining.timeoutMs);
  if (signal.aborted) throw new QuasitError(codes.cancelled, "Invocation cancelled");
  if (timeoutMs === 0) throw new QuasitError(codes.timeout, "TypeScript deadline expired");

  // A failed call rejects in the guest with its code. The caller's own end aborts `signal`, which stops the sandbox
  // before that rejection can reach the guest, so the task fails with it and cannot catch it.
  try {
    // One past the budget left, so the engine refuses the first call it cannot admit, which the task can catch. A
    // task that calls again after that is stopped in the sandbox. The host's own cap is checked before it is clamped.
    const maxCalls = Math.min(nonnegativeCap(ceilings.maxCalls, Infinity), remaining.maxToolCalls + 1);
    // One message past the budget left, the same way: the engine charges the first argument that crosses the budget
    // and decides how it fails, and the sandbox stops only arguments after that.
    const maxToolBytes = Math.min(nonnegativeCap(ceilings.maxToolBytes, Infinity), remaining.maxBytes + maxBytes);
    const bind = ({ name }: { name: string }): [string, SandboxTool] => [name, args => invocation.call(name, args)];
    const tools = Object.fromEntries(invocation.tools.map(bind));
    const output = await runSandbox({
      source,
      input,
      signal,
      tools,
      limits: { ...ceilings, timeoutMs, maxCalls, maxToolBytes },
    });
    if (!output || typeof output !== "object" || Array.isArray(output))
      throw new QuasitError(codes.invalid, "Expected a TypeScript task output object");
    return output;
  } catch (error) {
    throw failure(error);
  }
}
