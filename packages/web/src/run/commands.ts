import { type CancelAnswer, cancelSavedRun, type SavedFailure } from "@quasit/api/internal";

import { ApiError, describe, type via } from "../api/client.js";
import { route } from "../routes/hashes.js";
import { isOngoing } from "../runs/status.js";
import { type Command, commandOf, startRun } from "../saved/command.js";

import type { Repeat } from "./again.js";
import { isNotThere } from "./read.js";

const againAction = (runId: string) => "run-again/" + runId;
export const againCommand = (runId: string) => commandOf(againAction(runId));
export const stopCommand = (runId: string) => commandOf("stop-run/" + runId);

const obstacles: Readonly<Record<string, string>> = {
  unknown_task: "the task is not live",
  input_refused: "the live version of the task does not take this input",
};

/** Why a run was not started, by what stands in its way where the server tells that. */
function refusalText(error: unknown) {
  const { refusals = [] } = (error instanceof ApiError ? error.details : {}) as Partial<SavedFailure>;
  return refusals.map(({ code }) => obstacles[code] ?? code).join(", ") || describe(error);
}

/** Run the live version of the task with the same input. Answers the run that this started, if it did. */
export async function rerun(runId: string, { taskId, input }: Repeat) {
  const settled = await startRun(againAction(runId), { kind: "task", taskId, input });
  return settled?.state === "completed" ? settled.answer.result.runId : undefined;
}

/** Why the last request to run a run again started none, if it was refused. */
export function againText(outcome: ReturnType<Command["outcome"]>) {
  return outcome?.state === "refused" ? "The run could not be started again: " + refusalText(outcome.error) : undefined;
}

interface Stopped {
  readonly state: "completed";
  readonly told: CancelAnswer;
}

/**
 * Sends the request to stop a run. Only the first one for a run counts, so it has no need of a receipt. After one
 * without an answer that the run is not there says nothing of it, as the run can have been stopped and deleted since.
 */
function stopRequest(runId: string) {
  let isRepeated = false;
  return async (request: Record<string, never>, options: { readonly via: typeof via }): Promise<Stopped> => {
    const wasAsked = isRepeated;
    isRepeated = true;
    try {
      const told = (await cancelSavedRun(encodeURIComponent(runId), request, options)) as CancelAnswer | undefined;
      if (told?.state === undefined) {
        throw new Error("The server gave no answer of its API");
      }
      return { state: "completed", told };
    } catch (error) {
      throw wasAsked && isNotThere(error) ? new Error("The run is not there any more", { cause: error }) : error;
    }
  };
}

/** Ask for the run to be stopped. */
export const stopRun = (runId: string) => stopCommand(runId).begin(stopRequest(runId), () => ({}));

const tooLate = "Too late: the run had ended before it could be stopped.";

/** What came of the request to stop a run that has this status by now. Nothing once that is all there is to say. */
export function stopText(outcome: ReturnType<Command["outcome"]>, status: string) {
  if (outcome?.state === "refused") {
    return "The run could not be stopped: " + describe(outcome.error);
  }
  return outcome?.state === "completed" ? stoppedText((outcome.answer as Stopped).told, status) : undefined;
}

function stoppedText(told: CancelAnswer, status: string) {
  if (told.state === "ended" || told.resolution === "lost") {
    return tooLate;
  }
  if (isOngoing(status)) {
    return "The run is asked to stop. What it is doing now can still be finished, and nothing that it did is undone.";
  }
  return status === "cancelled" ? undefined : tooLate;
}

/** Whether the address `hash` is still the page of the run `runId`, so that its answer may open the run it started. */
export const stillOn = (runId: string, hash: string) => route(hash).runId === runId;
