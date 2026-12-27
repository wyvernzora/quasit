import { useSyncExternalStore } from "react";

import { describe, post, type RunSummary } from "./api.js";
import { route } from "./route.js";

/** What running a run again came to: the run it started, or why none started. */
export type RerunOutcome = { readonly runId: string } | { readonly error: string };

/**
 * The requests in flight, by the run they start again, kept outside any component so that leaving the run's page and
 * opening it again finds the request still in flight; and what re-renders when one starts or settles.
 */
const inFlight = new Map<string, Promise<RerunOutcome>>();
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/**
 * Start a run of `run`'s task again with `input`, the input its root recorded, and settle on what came of it. While a
 * request for the run waits for its answer, asking again sends none and settles on that request's answer.
 */
export function rerun(run: RunSummary, input: unknown): Promise<RerunOutcome> {
  const held = inFlight.get(run.runId);
  if (held) return held;
  const request = post<{ runId: string }>("/runs", { task: run.task, input })
    .then(
      ({ runId }): RerunOutcome => ({ runId }),
      (refusal: unknown): RerunOutcome => ({ error: describe(refusal) }),
    )
    .finally(() => {
      inFlight.delete(run.runId);
      changed();
    });
  inFlight.set(run.runId, request);
  changed();
  return request;
}

/** Whether running the run `runId` again waits for the server's answer, for a component. */
export const useRerunning = (runId: string) => useSyncExternalStore(subscribe, () => inFlight.has(runId));

/** Whether the address `hash` is still the page of the run `runId`, so that its answer may open the run it started. */
export const stillOn = (runId: string, hash: string) => route(hash).runId === runId;
