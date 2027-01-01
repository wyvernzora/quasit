import { DBOS } from "@dbos-inc/dbos-sdk";

import type { FrameBodies, FrameKind } from "../frames/kinds.js";
import { type FrameSealing, openFrame, sealFrame, type StepHead } from "../frames/seal.js";
import { OutsideRunError, stopsRun } from "../library.js";
import { safeFailure } from "../safe-failure.js";

import { type StepStops, untilStopped } from "./step-stops.js";

/**
 * Record a frame as the next step of the run whose ID is the sealing's lineage, and answer what is then stored. The
 * head's operation has to be that step's, or what is stored does not open. A step that an earlier attempt saved is
 * answered from the library without a call of `write`. The step takes its number before anything is awaited.
 */
export async function recordFrame<K extends FrameKind>(
  head: StepHead<K>,
  write: () => Promise<FrameBodies[K]>,
  sealing: FrameSealing,
  stops: StepStops,
) {
  if (!DBOS.isInWorkflow() || DBOS.workflowID !== sealing.lineage) {
    throw new OutsideRunError("A step is recorded only by its own run");
  }
  const seal = async () => {
    try {
      return await sealFrame(head, await untilStopped(stops, write), sealing);
    } catch (error) {
      // The library stores whatever else a step throws.
      throw stopsRun(error) ? error : safeFailure(error);
    }
  };
  return openFrame(await DBOS.runStep(seal, { name: head.operation.name }), head, sealing);
}
