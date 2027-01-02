import { type CancellationIntent, readCancellations } from "../../store/cancellation/store.js";
import { postgresInterruptionStore } from "../../store/interruptions/store.js";
import type { Queryable } from "../../store/queryable.js";
import { lockedRun, unfinishedStatuses } from "../cancellation/run-row.js";
import { waitingQueue } from "../library.js";

/** What is stored of a run while its row is locked. */
export interface HeldRun {
  readonly status: string;
  /** That of the execution that owns the run, null if none does. */
  readonly claim: string | null;
  readonly queue: string | null;
  readonly request: CancellationIntent | undefined;
  /** Whether the run has a mark as interrupted. */
  readonly isMarked: boolean;
}

/** Who would end the run: a request to cancel it, or the execution with this claim, which found it interrupted. */
export type Ender = { readonly by: "cancel" } | { readonly by: "interruption"; readonly claim: string };

/** `cancel` and `mark` are to be done. Each of the others is why nothing is. */
export type Ending = "unasked" | "ended" | "cancel" | "disowned" | "marked" | "requested" | "mark";

export type Leaving = "disowned" | "requested" | "leave";

export type Waking = "requested" | "away" | "wake";

/**
 * Lock the run until the transaction ends and answer what is stored of it, undefined if this application has no such
 * run. The transaction is read committed.
 */
export async function holdRun(session: Queryable, runId: string): Promise<HeldRun | undefined> {
  const run = await lockedRun(session, runId);
  if (!run) {
    return undefined;
  }
  // Each in a later statement, since that of the lock does not see what was committed while it waited.
  const request = (await readCancellations(session, [runId])).get(runId);
  const mark = await postgresInterruptionStore(session).read(runId);
  const { status, claim, queue } = run;
  return { status, claim, queue, request, isMarked: mark !== undefined };
}

/** What comes of an unfinished run. It holds only for as long as the run's row is locked. */
export function endingOf(run: HeldRun, ender: Ender): Ending {
  const isRequested = isToBeCancelled(run);
  if (ender.by === "cancel") {
    if (!isRequested) {
      return "unasked";
    }
    return unfinishedStatuses.includes(run.status) ? "cancel" : "ended";
  }
  if (run.claim !== ender.claim) {
    return "disowned";
  }
  if (run.isMarked) {
    return "marked";
  }
  return isRequested ? "requested" : "mark";
}

/** Whether the execution with this claim may have the run leave for a wait. It holds as `endingOf` does. */
export function leavingOf(run: HeldRun, claim: string): Leaving {
  if (run.claim !== claim || run.status !== "PENDING") {
    return "disowned";
  }
  return isToBeCancelled(run) ? "requested" : "leave";
}

/**
 * Whether the run may go on after its wait. It holds as `endingOf` does. The library would also resume a run that was
 * cancelled, and take one from the execution that has it, so only one that still lies where it waits is woken.
 */
export function wakingOf(run: HeldRun): Waking {
  if (isToBeCancelled(run)) {
    return "requested";
  }
  return run.status === "ENQUEUED" && run.queue === waitingQueue ? "wake" : "away";
}

/** Whether a request to cancel the run is not decided yet. */
const isToBeCancelled = ({ request }: HeldRun) => request?.resolution === null;
