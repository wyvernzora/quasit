import { DBOS, Error as LibraryError } from "@dbos-inc/dbos-sdk";

import type { FrameBodies, FrameKind } from "../frames/kinds.js";
import { type FrameSealing, openFrame, sealFrame, type StepHead } from "../frames/seal.js";
import { OutsideRunError, stopsRun } from "../library.js";
import { safeFailure } from "../safe-failure.js";

import { type StepStops, untilStopped } from "./step-stops.js";

export interface RecordStops extends StepStops {
  /** Aborts at the cutoff of a close. */
  readonly cutoff: AbortSignal;
}

/**
 * Record a frame as the next step of the run whose ID is the sealing's lineage, and answer what is then stored. The
 * head's operation has to be that step's, or what is stored does not open. A step that an earlier attempt saved is
 * answered from the library without a call of `write`. The step takes its number before anything is awaited.
 *
 * What was settled before the cutoff may still be stored after it, and nothing that the cutoff causes is recorded. A
 * discovery is not handed over then either: the next launch begins only a run that has saved nothing, and ends any other.
 * It fails by an error that the library stores nowhere.
 */
export async function recordFrame<K extends FrameKind>(
  head: StepHead<K>,
  write: () => Promise<FrameBodies[K]>,
  sealing: FrameSealing,
  stops: RecordStops,
) {
  if (!DBOS.isInWorkflow() || DBOS.workflowID !== sealing.lineage) {
    throw new OutsideRunError("A step is recorded only by its own run");
  }
  const seal = async () => {
    try {
      const sealed = await sealFrame(head, await untilStopped(stops, write), sealing);
      if (head.kind === "discovery" && stops.cutoff.aborted) {
        throw new LibraryError.DBOSWorkflowConflictError(sealing.lineage);
      }
      return sealed;
    } catch (error) {
      // The library stores whatever else a step throws.
      throw stopsRun(error) ? error : safeFailure(error);
    }
  };
  return openFrame(await DBOS.runStep(seal, { name: head.operation.name }), head, sealing);
}
