import { addAbortListener } from "node:events";

/**
 * Close the gate that every action of the run has to pass, for good, and resolve once that is so: from then on no
 * attempt at the run in this process begins an action, whether it has begun itself or comes later. An action that began
 * before may still go on. What passes the gate looks at it synchronously, right before it sends. Rejects if the gate
 * may still be open. It may be called again for a run whose gate is closed.
 *
 * Only the process that executes the runs of the database can give this. If it executes none, there is nothing to close.
 */
export type CloseGate = (runId: string) => Promise<void>;

/** What the work comes to, or the reason of the signal if that aborts first. The work itself goes on. */
export async function unlessAborted<Result>(signal: AbortSignal, work: Promise<Result>): Promise<Result> {
  const { promise: aborted, reject } = Promise.withResolvers<never>();
  const listener = addAbortListener(signal, () => {
    reject(signal.reason as Error);
  });
  try {
    return await Promise.race([work, aborted]);
  } finally {
    listener[Symbol.dispose]();
  }
}
