import { codes, QuasitError } from "@quasit/core";

import { bindSession } from "../session/bind.js";
import { prepareSession, preparePrompt } from "../session/request.js";

import type { Prompt, SessionOptions } from "./contract.js";
import type { HostState } from "./host.js";
import type { InferenceInvocation } from "./recorder.js";

async function openSession(
  host: HostState,
  request: SessionOptions,
  invocation?: InferenceInvocation,
  signal = invocation?.signal,
) {
  if (host.closing) {
    throw new QuasitError(codes.closed, "Runtime closed");
  }
  const { backend, pool, sessions, metrics } = host;
  const { options, tools, limits } = prepareSession(request, host.ceilings);
  await pool.take(signal);
  try {
    // The request can be cancelled while take() resumes. Open nothing for it then.
    if (signal?.aborted) {
      throw new QuasitError(codes.cancelled, "Session request cancelled");
    }
    const conversation = await backend.open({ ...options, tools }, limits, invocation);
    const session = bindSession({
      conversation,
      tools,
      metrics,
      limits,
      idleMs: host.idleMs,
      release: () => {
        sessions.delete(session);
        pool.release();
      },
    });
    sessions.add(session);
    metrics.stats.opened++;
    return session;
  } catch (error) {
    pool.release();
    throw error;
  }
}

export async function createSession(
  host: HostState,
  options: SessionOptions,
  invocation?: InferenceInvocation,
  signal?: AbortSignal,
) {
  const opened = openSession(host, options, invocation, signal);
  host.opening.add(opened);
  try {
    const session = await opened;
    if (host.closing) {
      throw new QuasitError(codes.closed, "Runtime closed");
    }
    return session;
  } finally {
    host.opening.delete(opened);
  }
}

export async function runDirect(
  host: HostState,
  { prompt, outputSchema, signal, onUpdate, ...options }: SessionOptions & Prompt,
) {
  const input = {
    prompt,
    ...(outputSchema !== undefined && { outputSchema: structuredClone(outputSchema) }),
    ...(signal && { signal }),
    ...(onUpdate && { onUpdate }),
  };
  preparePrompt(input);
  const session = await createSession(host, options, undefined, signal);
  try {
    return await session.prompt(input);
  } finally {
    void session.close();
  }
}
