import type { FoundInterruption, InterruptionReason } from "../../store/interruptions/store.js";
import type { Queryable } from "../../store/queryable.js";
import { awaitSavedSteps } from "../journal/saved-steps.js";
import { stopsRun } from "../library.js";
import { type Reading, refuseStopped } from "../patient-read.js";
import { interruptedCode, SafeFailure } from "../safe-failure.js";

import { type FoundRun, savedHistory } from "./history.js";
import { markInterrupted, readMark } from "./mark.js";

/** A run ends with this because it was found unfinished, and what it saved does not say how it could safely go on. */
export class RunInterrupted extends SafeFailure {
  readonly reason: InterruptionReason;
  readonly position: number;
  readonly count: number;

  constructor({ reason, position, count }: FoundInterruption) {
    super(interruptedCode);
    this.reason = reason;
    this.position = position;
    this.count = count;
  }
}

/** The run could not be marked. It may have a mark all the same, since the answer to the statement can be lost. */
export class MarkFailed extends Error {
  readonly reason: InterruptionReason;
  readonly position: number;
  readonly count: number;

  constructor({ reason, position, count }: FoundInterruption) {
    super("The run could not be marked as interrupted");
    this.reason = reason;
    this.position = position;
    this.count = count;
  }
}

/**
 * The names of the run's saved steps, if it saved none or its root has ended. Any other run ends here, once it has its
 * mark. A mark that it has already is not worked out again.
 */
export async function answeredSteps(
  run: FoundRun,
  db: Queryable,
  reading: Reading,
): Promise<ReadonlyMap<number, string>> {
  const { id } = run;
  await refuseStopped(id, reading);
  const mark = await readMark(db, id, reading);
  if (mark) {
    await refuseStopped(id, reading);
    throw new RunInterrupted(mark);
  }
  const history = await savedHistory(run, reading);
  if (!history) {
    return new Map();
  }
  if (history.isComplete) {
    return awaitSavedSteps(id, reading);
  }
  return interrupt(id, history.interruption, { db, reading });
}

/** Mark the run and end it. */
async function interrupt(
  id: string,
  interruption: FoundInterruption,
  { db, reading }: { readonly db: Queryable; readonly reading: Reading },
): Promise<never> {
  await markInterrupted(db, id, interruption, reading).catch((error: unknown) => {
    throw stopsRun(error) ? error : new MarkFailed(interruption);
  });
  await refuseStopped(id, reading);
  throw new RunInterrupted(interruption);
}
