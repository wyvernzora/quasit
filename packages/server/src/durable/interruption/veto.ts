import type { UnansweredCalls } from "../../store/interruptions/store.js";
import type { Queryable } from "../../store/queryable.js";
import { stepNameForm } from "../journal/open.js";
import { awaitSavedSteps } from "../journal/saved-steps.js";
import { stopsRun } from "../library.js";
import { type Reading, refuseStopped } from "../patient-read.js";
import { interruptedCode, SafeFailure } from "../safe-failure.js";

import { markInterrupted } from "./mark.js";
import { unansweredCalls } from "./scan.js";

/** A run ends with this because calls of it were opened and have no saved result, so that nobody knows if they were made. */
export class RunInterrupted extends SafeFailure {
  readonly position: number;
  readonly count: number;

  constructor({ position, count }: UnansweredCalls) {
    super(interruptedCode);
    this.position = position;
    this.count = count;
  }
}

/** The run could not be marked. It may have a mark all the same, since the answer to the statement can be lost. */
export class MarkFailed extends Error {
  readonly position: number;
  readonly count: number;

  constructor({ position, count }: UnansweredCalls) {
    super("The run could not be marked as interrupted");
    this.position = position;
    this.count = count;
  }
}

/**
 * The names of the run's saved steps, whose calls all have a result. A run with one that has none ends here, once it has
 * its mark. There is no exception for a call that only reads, is mocked or never left the server.
 */
export async function answeredSteps(id: string, db: Queryable, reading: Reading) {
  const steps = await awaitSavedSteps(id, reading);
  // The steps are those of another attempt if one took the run over while they were read.
  await refuseStopped(id, reading.closing);
  const calls = unansweredCalls(steps, stepNameForm);
  if (!calls) {
    return steps;
  }
  await markInterrupted(db, id, calls, reading).catch((error: unknown) => {
    throw stopsRun(error) ? error : new MarkFailed(calls);
  });
  await refuseStopped(id, reading.closing);
  throw new RunInterrupted(calls);
}
