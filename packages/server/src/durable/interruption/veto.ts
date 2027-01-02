import { QuasitError } from "@quasit/core";

import type { FoundInterruption } from "../../store/interruptions/store.js";
import { type Asking, refuseAsked } from "../cancellation/before-attempt.js";
import { CancellationRequestedError } from "../cancellation/requested.js";
import type { Sessions } from "../changes/transaction.js";
import { sealFrame } from "../frames/seal.js";
import { stopsRun } from "../library.js";
import { type Reading, refuseStopped } from "../patient-read.js";
import { interruptedCode, SafeFailure } from "../safe-failure.js";

import { savedHistory } from "./history.js";
import { markInterrupted, readMark } from "./mark.js";
import { ceilingsOf, type FoundRun, type RootClose } from "./root.js";
import { rootPath } from "./tree.js";

/** A run ends with this because it was found unfinished, and what it saved does not say how it could safely go on. */
export class RunInterrupted extends SafeFailure {
  constructor(readonly found: FoundInterruption) {
    super(interruptedCode);
  }
}

/** The run could not be marked. It may have a mark all the same, since the answer to its commit can be lost. */
export class MarkFailed extends Error {
  constructor(readonly found: FoundInterruption) {
    super("The run could not be marked as interrupted");
  }
}

/** A run whose envelope may still have to be read. */
interface TakenRun extends Omit<FoundRun, "envelope"> {
  readonly envelope: (reading: Reading) => Promise<FoundRun["envelope"]>;
}

interface Ending extends Asking {
  /** For the transaction that marks the run. */
  readonly sessions: Sessions;
}

/**
 * Decide what becomes of the run by what it has saved, before anything of it but its envelope is read. One whose root
 * has ended ends as that did. Any other that has saved something ends here too, once it has its mark. A mark that it
 * has already is not worked out again, and comes before the envelope and before a request to cancel the run, as its end
 * does. Answers the result of a run whose root had succeeded, and nothing only if the run has saved nothing, so that it
 * begins.
 */
export async function answeredSteps(
  { envelope, ...found }: TakenRun,
  asking: Ending,
  reading: Reading,
): Promise<string | undefined> {
  const { id } = found;
  await refuseStopped(id, reading);
  const mark = await readMark(asking.db, id, reading);
  if (mark) {
    await refuseStopped(id, reading);
    throw new RunInterrupted(mark);
  }
  const run = { ...found, envelope: await envelope(reading) };
  const history = await savedHistory(run, reading);
  if (!history) {
    return undefined;
  }
  const { close, interruption } = history;
  return close ? finish(run, close, reading) : interrupt(id, interruption, asking, reading);
}

/** End the run as its root did, of whose failure only the code is told. */
async function finish({ id, keys, envelope }: FoundRun, close: RootClose, reading: Reading) {
  const sealing = { keys, lineage: id, maxBytes: ceilingsOf(envelope).frame };
  // Not as the step has it, whose seal is for that step alone.
  const result = await sealFrame({ kind: "close", path: rootPath }, close, sealing);
  await refuseStopped(id, reading);
  if (close.status !== "succeeded") {
    throw new QuasitError(close.error, "The run had failed");
  }
  return result;
}

/** Mark the run and end it, unless it is not decided what comes of a request to cancel it, which then ends it. */
async function interrupt(
  id: string,
  interruption: FoundInterruption,
  asking: Ending,
  reading: Reading,
): Promise<never> {
  await markInterrupted(asking.sessions, id, interruption, reading).catch(async (error: unknown) => {
    if (error instanceof CancellationRequestedError) {
      await refuseAsked(id, asking, reading);
    }
    throw stopsRun(error) ? error : new MarkFailed(interruption);
  });
  await refuseStopped(id, reading);
  throw new RunInterrupted(interruption);
}
