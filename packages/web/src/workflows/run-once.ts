import { useSyncExternalStore } from "react";

import { post } from "../api/client.js";
import type { Workflow } from "../settings/document.js";

/** What `POST /workflows/<id>/run` answers: the run it started, `{}` when a poll returned nothing, or a refusal. */
export type RunOnceOutcome = { readonly runId?: string } | { readonly error: unknown };

/** The requests in flight, by workflow ID, and what re-renders when one starts or settles. */
const inFlight = new Map<string, Promise<RunOnceOutcome>>();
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
 * Start one run of a workflow by hand, outside its schedule, and settle on what came of it. While a request for the
 * workflow waits for its answer, asking again sends none and settles on that request's answer.
 */
export function runOnce(workflow: Workflow): Promise<RunOnceOutcome> {
  const held = inFlight.get(workflow.id);
  if (held) {
    return held;
  }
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
