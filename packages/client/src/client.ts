import { codes, QuasitError, type Peer, type Reply, type Result } from "@quasit/protocol";

import type { ActiveTurns } from "./callbacks.js";
import type { Prompt } from "./prompt.js";
import { openSession, type SessionConfig, type Session } from "./session.js";

export interface Client {
  listWorkers(): Promise<Reply<"workers/list">>;
  describeWorker(worker: string): Promise<Reply<"workers/describe">>;
  listModels(worker: string): Promise<Reply<"models/list">>;
  createSession(options: SessionConfig): Promise<Session>;
  run(input: SessionConfig & Prompt): Promise<Result>;
  close(): void;
}

export function createClient(peer: Peer, active: ActiveTurns): Client {
  const createSession = (options: SessionConfig) => openSession(peer, active, options);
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
