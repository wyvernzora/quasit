import { setTimeout as sleep } from "node:timers/promises";

import type { Queryable } from "../../store/queryable.js";
import { isPassingCheck, type Reading, readPatiently, refuseStopped } from "../patient-read.js";

import type { Fence } from "./attempts.js";
import { unlessAborted } from "./gate.js";
import { CancellationRequestedError, requestFor } from "./requested.js";

export interface Asking {
  readonly db: Queryable;
  readonly fence: Pick<Fence, "close" | "decided">;
}

const waiting = { msg: "run waiting to read whether it is to be cancelled", code: "cancellations_unavailable" };

/** As often as the library looks at its steps for the same. */
const lookAgainMs = 1_000;

/**
 * Let an attempt that has registered go on only if nobody asked for its run to be cancelled. If somebody did, wait until
 * that is decided, since a failure would end the run first, and then reject as the library does for a run that has
 * ended. The pass over the pending requests may not have come to this one yet, or not see it until its next round.
 *
 * Waits, however long, for a database that cannot tell or a request that nobody decides, and rejects if the runs close
 * or the library stops the run, also for its timeout. The run must not have recorded a step.
 */
export async function refuseAsked(id: string, { db, fence }: Asking, reading: Reading) {
  const read = () => requestFor(db, id);
  const ended = AbortSignal.any([reading.closing, fence.decided]);
  const asked = readPatiently(id, { read, isPassing: isPassingCheck, waiting }, { ...reading, closing: ended });
  const intent = await unlessAborted(ended, asked).catch((error: unknown) => {
    // The read can stall, and a decision tells all that it could.
    if (fence.decided.aborted) {
      return { resolution: "decided" };
    }
    throw error;
  });
  if (!intent) {
    return;
  }
  fence.close();
  while (intent.resolution === null) {
    await sleep(lookAgainMs, undefined, { signal: reading.closing }).catch(() => undefined);
    await refuseStopped(id, reading);
  }
  await refuseStopped(id, reading);
  // Somebody had the library take up again a run whose request was decided.
  throw new CancellationRequestedError("The run was asked to be cancelled");
}
