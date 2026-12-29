import { useSyncExternalStore } from "react";

import type { RunSummary, StartRunBody } from "@quasit/api";

import { describe, unanswered } from "../api/client.js";
import { startRun } from "../api/runs.js";
import { route } from "../routes/hashes.js";
import { mayHaveStartedText } from "../runs/words.js";
import { shortName } from "../tasks/sets.js";

/** What running a run again came to: the run it started, why none started, or no answer, so that one may have. */
export type RerunOutcome = { readonly runId: string } | { readonly error: string } | { readonly unanswered: true };

/**
 * The requests in flight, by the run they start again, and what the last one that settled failed with, kept outside
 * any component so that leaving the run's page and opening it again finds the request still in flight, or its
 * failure; and what re-renders when one starts or settles.
 */
const inFlight = new Map<string, Promise<RerunOutcome>>();
const failures = new Map<string, string>();
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) {
    listener();
  }
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/**
 * Start a run of `run`'s task again with `input`, the input its root recorded, and settle on what came of it. While a
 * request for the run waits for its answer, asking again sends none and settles on that request's answer.
 */
export function rerun(run: RunSummary, input: NonNullable<StartRunBody["input"]>): Promise<RerunOutcome> {
  const held = inFlight.get(run.runId);
  if (held) {
    return held;
  }
  const request = startRun({ task: run.task, input })
    .then(({ runId }): RerunOutcome => ({ runId }))
    // Also an answer that is not JSON, which may still have started one.
    .catch((refusal: unknown): RerunOutcome =>
      unanswered(refusal) ? { unanswered: true } : { error: describe(refusal) },
    )
    .then(outcome => {
      inFlight.delete(run.runId);
      const text = failureText(run, outcome);
      if (text !== undefined) {
        failures.set(run.runId, text);
      }
      changed();
      return outcome;
    });
  failures.delete(run.runId);
  inFlight.set(run.runId, request);
  changed();
  return request;
}

/** What a request that started no run says: why none started, or that one may have when the server did not answer. */
const failureText = (run: RunSummary, outcome: RerunOutcome) =>
  "runId" in outcome
    ? undefined
    : "error" in outcome
      ? "The run could not be started again: " + outcome.error
      : mayHaveStartedText(shortName(run.task));

/** What the last request to run the run `runId` again failed with, unless another has started since. */
export const failureOf = (runId: string) => failures.get(runId);

/** The same, for a component. */
export const useRerunFailure = (runId: string) => useSyncExternalStore(subscribe, () => failureOf(runId));

/** Whether running the run `runId` again waits for the server's answer, for a component. */
export const useRerunning = (runId: string) => useSyncExternalStore(subscribe, () => inFlight.has(runId));

/** Whether the address `hash` is still the page of the run `runId`, so that its answer may open the run it started. */
export const stillOn = (runId: string, hash: string) => route(hash).runId === runId;
