import { ApiError, describe } from "../api/client.js";
import { mayHaveStartedText, shortRun } from "../runs/words.js";
import type { Workflow } from "../settings/document.js";
import { shortName } from "../tasks/sets.js";

import type { RunOnceOutcome } from "./run-once.js";

/**
 * What a refusal of running a workflow once says, by the server's answer, or with no answer that a run may have
 * started, since the server may have started one before the answer was lost.
 */
function refusalText(error: unknown, workflow: Workflow) {
  if (!(error instanceof ApiError)) {
    return mayHaveStartedText(workflow.name);
  }
  const { name } = workflow;
  const { status, code, details } = error;
  if (status === 404) {
    return name + " is no longer in the server's settings, so it did not run.";
  }
  if (status === 409) {
    return conflictText(error, name) ?? name + " did not run: " + describe(error);
  }
  if (status === 502 && code === "poll_failed") {
    const source = typeof details.error === "string" ? details.error : "an error";
    return (
      "Polled " +
      shortName(workflow.trigger.source) +
      " for " +
      name +
      ", but the poll failed with " +
      source +
      ". No run started."
    );
  }
  if (status === 503) {
    return code === "closed"
      ? "The server is shutting down, so " + name + " did not run."
      : "The server is unavailable right now, so " + name + " did not run. Try again later.";
  }
  return name + " did not run: " + describe(error);
}

/** What a 409 refusal says, by its code, or none for a code it does not name. */
function conflictText(error: ApiError, name: string) {
  if (error.code === "running") {
    return name + " is still running. Try again when its run has ended.";
  }
  if (error.code === "invalid") {
    return error.message;
  }
  if (error.code === "conflict") {
    return name + " changed on the server while it was being run, so no run started. Try again.";
  }
  return undefined;
}

/**
 * The toast that says what came of running a workflow once: the run it started, by its short ID; that its poll
 * returned nothing, so none started; or why none started.
 */
export function runOnceText(outcome: RunOnceOutcome, workflow: Workflow) {
  if ("error" in outcome) {
    return refusalText(outcome.error, workflow);
  }
  if (outcome.runId !== undefined) {
    return (
      "Started " +
      shortRun(outcome.runId) +
      " of " +
      shortName(workflow.task) +
      " by hand, with " +
      workflow.name +
      "’s input. The schedule is unchanged."
    );
  }
  return (
    "Polled " +
    shortName(workflow.trigger.source) +
    " for " +
    workflow.name +
    ". It returned nothing, so no run started. The schedule is unchanged."
  );
}
