import { codes, QuasitError, type Peer, type Reply, type Result } from "@quasit/protocol";

import type { ActiveTurns } from "./callbacks.js";
import type { Prompt } from "./prompt.js";
import { openSession, type SessionConfig, type Session } from "./session.js";

/** One authenticated connection that can carry multiple independent sessions. */
export interface Client {
  /** Discover available workers without opening a session. */
  listWorkers(): Promise<Reply<"workers/list">>;
  /** Read the worker’s capacity, idle timeout and per-prompt limits. */
  describeWorker(worker: string): Promise<Reply<"workers/describe">>;
  /** List the configured model IDs and supported reasoning levels for this worker. */
  listModels(worker: string): Promise<Reply<"models/list">>;
  /** Open a conversation for related prompts. Close it in a finally block to release capacity. */
  createSession(options: SessionConfig): Promise<Session>;
  /**
   * Run one independent prompt in a disposable session. Read result.usage for its token counts, when available.
   * With an output schema, only a validated submission can complete the job.
   * Cleanup failures emit a QUASIT_CLEANUP_FAILED warning and preserve the prompt outcome.
   */
  run(input: SessionConfig & Prompt): Promise<Result>;
  /** Disconnect all sessions and signal active tools to stop. An external action may already have completed. */
  close(): void;
}

export function createClient(peer: Peer, active: ActiveTurns, includeUsage = false): Client {
  const createSession = (options: SessionConfig) => openSession(peer, active, options, includeUsage);
  return {
    listWorkers: () => peer.call("workers/list", {}),
    describeWorker: (worker: string) => peer.call("workers/describe", { worker }),
    listModels: (worker: string) => peer.call("models/list", { worker }),
    createSession,
    async run({ prompt, signal, onUpdate, outputSchema, ...config }: SessionConfig & Prompt) {
      if (signal?.aborted) throw new QuasitError(codes.cancelled, "Cancelled before run");
      const session = await createSession(config);
      try {
        return await session.prompt({
          prompt,
          ...(signal && { signal }),
          ...(onUpdate && { onUpdate }),
          ...(outputSchema !== undefined && { outputSchema }),
        });
      } finally {
        try {
          await session.close();
        } catch {
          // A cleanup failure cannot change whether the job already completed.
          process.emitWarning("Quasit could not confirm session cleanup", { code: "QUASIT_CLEANUP_FAILED" });
        }
      }
    },
    close: () => {
      peer.close();
    },
  };
}
