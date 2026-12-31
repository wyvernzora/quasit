import type { FrameSealing } from "../frames/seal.js";
import { openStep } from "../interruption/scan.js";
import type { SavedOperation } from "../journal/saved-steps.js";

import { type PrivateOperations, privateOperations } from "./operations.js";
import { operationReader, type RecordedOperation } from "./receipts.js";

/**
 * The private state that the saved steps of a run left, for an evaluation that goes on from them. It has to be made
 * before that evaluation begins, whose saved calls execute nothing, and goes on by its clock `now`. Every recorded
 * operation is applied once, in the order and at the time of its receipt. Rejects unless each does again exactly what
 * that says, and with that no operation is left out, repeated or out of its order.
 */
export async function restoredOperations(
  saved: AsyncIterable<SavedOperation>,
  sealing: FrameSealing,
  now: () => number,
): Promise<PrivateOperations> {
  const recorded = await recordedOperations(saved, sealing);
  const operations = privateOperations(now);
  for (const { call, receipt } of recorded.toSorted((one, other) => one.receipt.order - other.receipt.order)) {
    await operations.restore(call, receipt);
  }
  return operations;
}

async function recordedOperations(saved: AsyncIterable<SavedOperation>, sealing: FrameSealing) {
  const { read } = operationReader();
  const recorded: RecordedOperation[] = [];
  for await (const step of saved) {
    // The first is the discovery, which is no step of a call.
    const operation = step.position === 0 ? undefined : read(await openStep(step, sealing));
    if (operation) {
      recorded.push(operation);
    }
  }
  return recorded;
}
