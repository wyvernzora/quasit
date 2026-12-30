import { codes, QuasitError, type Invocation, type Json, type JsonObject } from "@quasit/core";

import type { SandboxOptions, SandboxTool } from "../sandbox/options.js";
import { SandboxError } from "../sandbox/error.js";
import { maxBytes } from "../sandbox/messages.js";
import { nonnegativeCap, defaultTimeoutMs } from "../sandbox/prepare.js";
import { runSandbox } from "../sandbox/run.js";

export type SandboxLimits = NonNullable<SandboxOptions["limits"]>;

export interface TaskRun {
  readonly source: string;
  readonly invocation: Invocation;
  readonly ceilings: SandboxLimits;
  readonly lifetime: AbortController;
}

const engineCodes = {
  invalid: codes.invalid,
  bridge: codes.invalid,
  limit: codes.limit,
  execution: codes.internal,
  cpu: codes.limit,
  timeout: codes.timeout,
  cancelled: codes.cancelled,
} as const;

function engineError(error: unknown) {
  if (error instanceof QuasitError) {
    return error;
  }
  if (error instanceof SandboxError) {
    return new QuasitError(engineCodes[error.code], error.message);
  }
  return new QuasitError(codes.internal, "TypeScript execution failed");
}

export async function runTask(run: TaskRun, input: JsonObject): Promise<JsonObject> {
  const { source, invocation, ceilings, lifetime } = run;
  const signal = AbortSignal.any([invocation.signal, lifetime.signal]);
  const remaining = invocation.limits;
  const timeoutMs = Math.min(ceilings.timeoutMs ?? defaultTimeoutMs, remaining.timeoutMs);
  if (signal.aborted) {
    throw new QuasitError(codes.cancelled, "Invocation cancelled");
  }
  if (timeoutMs === 0) {
    throw new QuasitError(codes.timeout, "TypeScript deadline expired");
  }

  // A failed call rejects in the guest with its code. The caller's own end aborts `signal`, which stops the sandbox
  // before that rejection can reach the guest, so the task fails with it and cannot catch it.
  try {
    const limits = { ...ceilings, timeoutMs, ...toolCaps(ceilings, remaining) };
    const { drained, startedAt } = invocation;
    const tools = boundTools(invocation);
    const output = await runSandbox({ source, input, signal, drained, startedAt, tools, limits });
    return taskOutput(output);
  } catch (error) {
    throw engineError(error);
  }
}

function toolCaps(ceilings: SandboxLimits, remaining: Invocation["limits"]) {
  // One past the budget left, so the engine refuses the first call it cannot admit, which the task can catch. A
  // task that calls again after that is stopped in the sandbox. The host's own cap is checked before it is clamped.
  const maxCalls = Math.min(nonnegativeCap(ceilings.maxCalls, Infinity), remaining.maxToolCalls + 1);
  // One message past the budget left, the same way: the engine charges the first argument that crosses the budget
  // and decides how it fails, and the sandbox stops only arguments after that.
  const maxToolBytes = Math.min(nonnegativeCap(ceilings.maxToolBytes, Infinity), remaining.maxBytes + maxBytes);
  return { maxCalls, maxToolBytes };
}

function boundTools(invocation: Invocation) {
  const bind = ({ name }: { name: string }): [string, SandboxTool] => [name, args => invocation.call(name, args)];
  return Object.fromEntries(invocation.tools.map(bind));
}

function taskOutput(output: Json): JsonObject {
  if (!output || typeof output !== "object" || Array.isArray(output)) {
    throw new QuasitError(codes.invalid, "Expected a TypeScript task output object");
  }
  return output;
}
