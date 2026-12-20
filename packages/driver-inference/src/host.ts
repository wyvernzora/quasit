import { type TaskDriver, codes, type Invocation, QuasitError } from "@quasit/core";

import type { InferenceDriverOptions, SessionOptions, Session, Tool } from "./contract.js";
import { boundedInteger, limitsFor } from "./limits.js";
import { Metrics } from "./metrics.js";
import type { Backend, InferenceDriver } from "./runtime.js";
import { bindSession } from "./session.js";
import { inferenceTasks } from "./inference-tasks.js";
import { SUBMIT } from "./submission.js";

function snapshot(tool: Tool): Tool {
  const { name, description, inputSchema, schemaTier } = tool;
  if (typeof name !== "string" || name === SUBMIT || !/^[a-zA-Z0-9_-]{1,64}$/.test(name))
    throw new QuasitError(codes.invalid, "Invalid or reserved tool name");
  if (typeof description !== "string" || description.length > 4096 || typeof tool.execute !== "function")
    throw new QuasitError(codes.invalid, "Invalid tool description or callback");
  return { name, description, inputSchema: structuredClone(inputSchema), schemaTier, execute: tool.execute.bind(tool) };
}

/** Reserve capacity before asynchronous setup. Shutdown also waits for pending opens. */
export function createHost(backend: Backend, options: InferenceDriverOptions): InferenceDriver & TaskDriver {
  const max = boundedInteger("maxSessions", options.maxSessions ?? 8);
  const idle = boundedInteger("idleMs", options.idleMs ?? 300000);
  const ceilings = limitsFor(options.limits ?? {});
  const sessions = new Set<Session>();
  const opening = new Set<Promise<Session>>();
  const metrics = new Metrics();
  const { stats } = metrics;
  let closing = false;
  const closed = Promise.withResolvers<undefined>();

  async function open(options: SessionOptions, invocation?: Invocation) {
    if (closing) throw new QuasitError(codes.closed, "Runtime closed");
    if (stats.active >= max) {
      stats.capacityRejections++;
      throw new QuasitError(codes.busy, "Runtime at capacity");
    }
    if (
      options.instructions !== undefined &&
      (typeof options.instructions !== "string" || options.instructions.length > 32768)
    )
      throw new QuasitError(codes.invalid, "Expected instructions up to 32768 characters");
    if (options.tools !== undefined && (!Array.isArray(options.tools) || options.tools.length > 64))
      throw new QuasitError(codes.invalid, "Expected an array of at most 64 tools");
    const limits = limitsFor(options, ceilings);
    const tools = (options.tools ?? []).map(snapshot);
    stats.active++;
    try {
      const conversation = await backend.open({ ...options, tools }, limits, invocation);
      const session = bindSession(conversation, tools, metrics, limits, idle, () => sessions.delete(session));
      sessions.add(session);
      stats.opened++;
      return session;
    } catch (error) {
      stats.active--;
      throw error;
    }
  }

  async function createSession(options: SessionOptions, invocation?: Invocation) {
    const opened = open(options, invocation);
    opening.add(opened);
    try {
      const session = await opened;
      if (closing) throw new QuasitError(codes.closed, "Runtime closed");
      return session;
    } finally {
      opening.delete(opened);
    }
  }

  async function shutdown(): Promise<undefined> {
    // Revoke live turns synchronously, even while another conversation is opening.
    for (const session of sessions) void session.close();
    await Promise.allSettled(opening);
    await Promise.all(Array.from(sessions, session => session.close()));
    await backend.settle();
  }

  return {
    ...inferenceTasks(backend.models, createSession),
    models: structuredClone(backend.models),
    stats: () => structuredClone(stats),
    createSession: options => createSession(options),
    async run({ prompt, outputSchema, signal, onUpdate, ...options }) {
      const input = {
        prompt,
        ...(outputSchema !== undefined && { outputSchema: structuredClone(outputSchema) }),
        ...(signal && { signal }),
        ...(onUpdate && { onUpdate }),
      };
      const session = await createSession(options);
      try {
        return await session.prompt(input);
      } finally {
        void session.close();
      }
    },
    close() {
      if (!closing) {
        closing = true;
        void shutdown().then(closed.resolve, closed.reject);
      }
      return closed.promise;
    },
  };
}
