import { DBOS } from "@dbos-inc/dbos-sdk";

import type { FrameBodies, FrameKind } from "../frames/kinds.js";
import { type FrameHead, type FrameSealing, openFrame, sealFrame } from "../frames/seal.js";
import { safeFailure } from "../safe-failure.js";

/** The library would do the step's work and record nothing, or record it in another run. */
export class OutsideRunError extends Error {
  override name = "OutsideRunError";
}

/**
 * Record a frame as the next step, called `name`, of the run whose ID is the sealing's lineage, and answer what is then
 * stored. A step that an earlier attempt saved is answered from the library without a call of `write`. The step takes
 * its number before anything is awaited.
 */
export async function recordFrame<K extends FrameKind>(
  name: string,
  head: FrameHead<K>,
  write: () => Promise<FrameBodies[K]>,
  sealing: FrameSealing,
) {
  if (!DBOS.isInWorkflow() || DBOS.workflowID !== sealing.lineage) {
    throw new OutsideRunError("A step is recorded only by its own run");
  }
  const seal = async () => {
    const body = await write();
    // The library stores whatever a step throws.
    return sealFrame(head, body, sealing).catch((error: unknown) => {
      throw safeFailure(error);
    });
  };
  return openFrame(await DBOS.runStep(seal, { name }), head, sealing);
}
