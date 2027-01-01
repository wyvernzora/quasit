import { setImmediate } from "node:timers/promises";

import { DBOS } from "@dbos-inc/dbos-sdk";

import { type Fence, type RunAttempts, runAttempts } from "./cancellation/attempts.js";
import { workUnderWay } from "./closing.js";
import { soleArgument } from "./history/argument.js";
import { executionEnd, refuseCancelled, stopsRun } from "./library.js";
import { refusalCodes } from "./refusal.js";
import { SafeFailure, safeFailure } from "./safe-failure.js";

/**
 * What a run does with its input. It may call the library's steps, and is called again when the run is recovered.
 * `closing` aborts when the runs begin to close, and a run whose steps this process has not begun to save is to stop
 * then. Any other goes on until the attempt's `cutoff`. A run that a close is to leave pending ends in the attempt's
 * `park`, and any other settles. It does either only once nothing that it began can still act.
 */
export type RunBody = (id: string, input: string, closing: AbortSignal, attempt: BodyAttempt) => Promise<string>;

/** What a body tells of its attempt, which counts as under way until it has ended and all it counted is stored. */
export interface BodyAttempt {
  readonly park: Park;
  /** Aborts at the cutoff of a close, a moment before its grace is over, and never before `closing`. */
  readonly cutoff: AbortSignal;
  readonly storing: Storing;
  /** Resolves once all that it counted is stored. Nothing may be counted after the first call. */
  readonly allStored: () => Promise<void>;
  /** What each action of the attempt has to pass, from before the attempt has done anything. */
  readonly fence: Fence;
}

/** Never settles, and says that the attempt that calls it does nothing any more. */
export type Park = () => Promise<never>;

/** Counts each step whose body there is, until the library has stored it. */
export type Storing = Pick<ReturnType<typeof workUnderWay>, "begin">;

/** The library finds the workflow of a stored run by this name. */
export const runWorkflowName = "run";

/**
 * How often a run may be taken up again before the library gives it up. Each launch that takes it off the queue counts,
 * also one that closes before the run begins.
 */
export const maxRecoveryAttempts = 100;

/** What the launch does with a run the library hands it. Set before each launch; a run keeps the one it began under. */
let execute: (id: string, given: readonly unknown[], ended: ExecutionEnd) => Promise<string>;

type ExecutionEnd = ReturnType<typeof executionEnd>;

/** Never settles, so that the run is still pending when the process ends and the next launch takes it up. */
const stayPending = () => new Promise<never>(() => undefined);

/**
 * Give the workflow its body, before a launch, and return what lets runs begin, what lets no more begin and what cuts
 * off those that go on. See `attemptsWith`.
 */
export function hostRuns(body: RunBody, onEnd?: () => void) {
  const hosting = attemptsWith(body, onEnd);
  execute = hosting.execute;
  return hosting;
}

/**
 * The attempts of one launch at its runs, and which of them are under way. `onEnd` is called each time that one is not
 * any more, and how the run ended, if it has, is stored by then.
 */
export function attemptsWith(body: RunBody, onEnd?: () => void) {
  const { promise: ready, resolve } = Promise.withResolvers<undefined>();
  const closing = new AbortController();
  const cutoff = new AbortController();
  const underWay = workUnderWay();
  const attempts = runAttempts();
  const attempt = async (id: string, given: readonly unknown[], ended: ExecutionEnd) => {
    const { fence, end } = beginAttempt(id, { underWay, attempts });
    const storing = workUnderWay();
    const allStored = () => stepsStored(storing);
    const park = async () => {
      await allStored();
      end();
      return stayPending();
    };
    try {
      await refuseCancelledAtFirst(id, closing.signal);
      // A close may have begun while that was asked.
      if (closing.signal.aborted) {
        return await park();
      }
      const attempted = { park, cutoff: cutoff.signal, storing, allStored, fence };
      return await body(id, onlyString(given), closing.signal, attempted);
    } finally {
      // Not awaited, since the library stores the outcome only once it has it.
      void allStored().then(ended).then(end).then(onEnd);
    }
  };
  return {
    underWay,
    attempts,
    /**
     * `given` has all arguments of the run. `ended` tells when the library is done with the execution, once that has
     * returned or thrown.
     */
    execute: async (id: string, given: readonly unknown[], ended: ExecutionEnd) => {
      await ready;
      return closing.signal.aborted ? stayPending() : attempt(id, given, ended);
    },
    letRunsBegin: () => {
      resolve(undefined);
    },
    letNoMoreBegin: closing.abort.bind(closing),
    /** What goes on is to stop, and nothing that this causes is recorded. */
    cutOff: cutoff.abort.bind(cutoff),
  };
}

interface Counting {
  readonly underWay: ReturnType<typeof workUnderWay>;
  readonly attempts: RunAttempts;
}

/** Count an attempt, before it does anything, until `end` is called. */
function beginAttempt(id: string, { underWay, attempts }: Counting) {
  const { fence, leave } = attempts.register(id);
  const endWork = underWay.begin();
  const end = () => {
    leave();
    endWork();
  };
  return { fence, end };
}

/**
 * Wait until the steps of an attempt that has ended are stored. None is counted after the first turn. An attempt ends
 * only once core's evaluation has settled, and by then every call has ended and no position is taken any more. So each
 * step has its body, and is counted before the turn is over, or never has one, as it waits for a turn that no longer
 * comes or was stopped, after which core gives none.
 */
async function stepsStored(storing: ReturnType<typeof workUnderWay>) {
  await setImmediate();
  await storing.stopped();
}

async function refuseCancelledAtFirst(id: string, closing: AbortSignal) {
  try {
    await refuseCancelled(id);
  } catch (error) {
    if (stopsRun(error)) {
      throw error;
    }
    // The library stores and logs any other error that a workflow throws, its cause too. A close may have made it.
    if (!closing.aborted) {
      throw safeFailure(error);
    }
  }
}

/** The library hands over whatever was queued, and a body that took one argument would not hear of any other. */
function onlyString(given: readonly unknown[]) {
  const argument = soleArgument(given);
  if ("failure" in argument) {
    throw new SafeFailure(refusalCodes.invalid);
  }
  return argument.sealed;
}

/** The one workflow every run executes. It is registered when this file is loaded, so before any launch. */
const runWorkflow = async (...given: unknown[]) => {
  const id = String(DBOS.workflowID);
  return execute(id, given, executionEnd(id));
};
DBOS.registerWorkflow(runWorkflow, { name: runWorkflowName, maxRecoveryAttempts });
