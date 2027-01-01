import type { SavedFailure } from "@quasit/api/internal";

import { ApiError, describe } from "../api/client.js";
import { route } from "../routes/hashes.js";
import { commandOf, startRun } from "../saved/command.js";
import { createStore } from "../saved/store.js";

import type { Repeat } from "./again.js";

/** What came of the last request to run a run again, if it was refused. */
interface Outcomes {
  readonly again?: { readonly refusal: string } | undefined;
}

/** By run, and for the whole page, so that what came of a request is there when the page of its run is opened again. */
const { store, set } = createStore<ReadonlyMap<string, Outcomes>>(new Map());

const tell = (runId: string, outcome: Outcomes) => {
  set(new Map(store.snapshot()).set(runId, { ...store.snapshot().get(runId), ...outcome }));
};

export const useOutcomes = (runId: string): Outcomes => store.useSnapshot().get(runId) ?? {};

const againAction = (runId: string) => "run-again/" + runId;
export const againCommand = (runId: string) => commandOf(againAction(runId));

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
  tell(runId, { again: undefined });
  const settled = await startRun(againAction(runId), { kind: "task", taskId, input });
  if (settled?.state === "refused") {
    tell(runId, { again: { refusal: "The run could not be started again: " + refusalText(settled.error) } });
  }
  return settled?.state === "completed" ? settled.answer.result.runId : undefined;
}

/** Whether the address `hash` is still the page of the run `runId`, so that its answer may open the run it started. */
export const stillOn = (runId: string, hash: string) => route(hash).runId === runId;
