import { type CancellationIntent, readCancellations } from "../../store/cancellation/store.js";
import { postgresInterruptionStore } from "../../store/interruptions/store.js";
import type { Queryable } from "../../store/queryable.js";
import { lockedRun, unfinishedStatuses } from "../cancellation/run-row.js";

/** What is stored of a run while its row is locked. */
export interface HeldRun {
  readonly status: string;
  /** That of the execution that owns the run, null if none does. */
  readonly claim: string | null;
  readonly request: CancellationIntent | undefined;
  /** Whether the run has a mark as interrupted. */
  readonly isMarked: boolean;
}

/** Who would end the run: a request to cancel it, or the execution with this claim, which found it interrupted. */
export type Ender = { readonly by: "cancel" } | { readonly by: "interruption"; readonly claim: string };

/** `cancel` and `mark` are to be done. Each of the others is why nothing is. */
export type Ending = "unasked" | "ended" | "cancel" | "disowned" | "marked" | "requested" | "mark";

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
  return { status: run.status, claim: run.claim, request, isMarked: mark !== undefined };
}

/** What comes of an unfinished run. It holds only for as long as the run's row is locked. */
export function endingOf(run: HeldRun, ender: Ender): Ending {
  const isRequested = run.request?.resolution === null;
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
