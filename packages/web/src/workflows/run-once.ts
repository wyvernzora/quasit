import { useSyncExternalStore } from "react";

import { ApiError, describe, post } from "../api/client.js";
import { mayHaveStartedText, shortRun } from "../runs/words.js";
import type { Workflow } from "../settings/document.js";
import { shortName } from "../tasks/sets.js";

/** What `POST /workflows/<id>/run` answers: the run it started, `{}` when a poll returned nothing, or a refusal. */
export type RunOnceOutcome = { readonly runId?: string } | { readonly error: unknown };

/** The requests in flight, by workflow ID, and what re-renders when one starts or settles. */
const inFlight = new Map<string, Promise<RunOnceOutcome>>();
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/**
 * Start one run of a workflow by hand, outside its schedule, and settle on what came of it. While a request for the
 * workflow waits for its answer, asking again sends none and settles on that request's answer.
 */
export function runOnce(workflow: Workflow): Promise<RunOnceOutcome> {
  const held = inFlight.get(workflow.id);
  if (held) return held;
  const request = post<{ runId?: string }>("/workflows/" + encodeURIComponent(workflow.id) + "/run", {})
    .then(
      answer => answer,
      (error: unknown) => ({ error }),
    )
    .finally(() => {
      inFlight.delete(workflow.id);
      changed();
    });
  inFlight.set(workflow.id, request);
  changed();
  return request;
}

/** Whether running the workflow with `id` once waits for the server's answer. */
export const runningOnce = (id: string) => inFlight.has(id);

/** The same, for a component, which renders again when it changes. */
export const useRunningOnce = (id: string) => useSyncExternalStore(subscribe, () => runningOnce(id));

/**
 * What a refusal of running a workflow once says, by the server's answer, or with no answer that a run may have
 * started, since the server may have started one before the answer was lost.
 */
function refusalText(error: unknown, { name, trigger }: Workflow) {
  if (!(error instanceof ApiError)) return mayHaveStartedText(name);
  const { status, code } = error;
  if (status === 404) return name + " is no longer in the server's settings, so it did not run.";
  if (status === 409 && code === "running") return name + " is still running. Try again when its run has ended.";
  if (status === 409 && code === "invalid") return error.message;
  if (status === 409 && code === "conflict")
    return name + " changed on the server while it was being run, so no run started. Try again.";
  if (status === 502 && code === "poll_failed")
    return (
      "Polled " +
      shortName(trigger.source) +
      " for " +
      name +
      ", but the poll failed with " +
      (error.error ?? "an error") +
      ". No run started."
    );
  if (status === 503 && code === "closed") return "The server is shutting down, so " + name + " did not run.";
  if (status === 503) return "The server is unavailable right now, so " + name + " did not run. Try again later.";
  return name + " did not run: " + describe(error);
}

/**
 * The toast that says what came of running a workflow once: the run it started, by its short ID; that its poll
 * returned nothing, so none started; or why none started.
 */
export function runOnceText(outcome: RunOnceOutcome, workflow: Workflow) {
  if ("error" in outcome) return refusalText(outcome.error, workflow);
  if (outcome.runId !== undefined)
    return (
      "Started " +
      shortRun(outcome.runId) +
      " of " +
      shortName(workflow.task) +
      " by hand, with " +
      workflow.name +
      "’s input. The schedule is unchanged."
    );
  return (
    "Polled " +
    shortName(workflow.trigger.source) +
    " for " +
    workflow.name +
    ". It returned nothing, so no run started. The schedule is unchanged."
  );
}
