import { codes, ReplayError } from "@quasit/core";

import type { FoundInterruption, InterruptionReason } from "../../store/interruptions/store.js";
import { encodeJson } from "../encode-json.js";
import type { EnvelopeBody, FrameBodies } from "../frames/kinds.js";
import { type FrameSealing, openFrame } from "../frames/seal.js";
import { ceilingsFor } from "../journal/ceilings.js";
import { stepNameForm } from "../journal/open.js";
import { type SavedOperation, savedOperations } from "../journal/saved-steps.js";
import type { KeyRing } from "../key-ring.js";
import type { Reading } from "../patient-read.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";
import { stepTags } from "../step-name.js";

import { Evidence } from "./evidence.js";
import { namedStep } from "./scan.js";
import { CallTree } from "./tree.js";

/** A run that was taken off the queue, as its envelope has it. */
export interface FoundRun {
  readonly id: string;
  readonly keys: KeyRing;
  readonly envelope: Pick<EnvelopeBody, "input" | "limits">;
}

/** What the saved steps of a run show, all of which were read and are its own. */
export interface SavedHistory {
  /** The root is closed and nothing of the run is missing. */
  readonly isComplete: boolean;
  /** Why the run is interrupted if it is not complete. */
  readonly interruption: FoundInterruption;
}

/** The kind of frame that a step of each tag keeps. */
const kinds = {
  [stepTags.taskOpen]: "open",
  [stepTags.taskEnter]: "enter",
  [stepTags.taskClose]: "close",
  [stepTags.leafOpen]: "open",
  [stepTags.leafResult]: "result",
} as const;

type StepBody = FrameBodies[(typeof kinds)[keyof typeof kinds]];

/**
 * Go through all that the run has saved, or answer nothing if that is nothing. Each step is opened for its own number,
 * name and place, and the first that is not what this server can have saved there ends the run: with a `RecordRefusal`
 * for its record, or a `ReplayError` for its place among the others. No body is kept.
 */
export async function savedHistory({ id, keys, envelope }: FoundRun, reading: Reading) {
  const sealing = { keys, lineage: id, maxBytes: ceilingsOf(envelope).frame };
  const evidence = new Evidence();
  const tree = new CallTree(evidence);
  let isEmpty = true;
  for await (const saved of savedOperations(id, reading)) {
    if (isEmpty) {
      isEmpty = false;
      await openDiscovery(saved, sealing);
    } else {
      await addStep(saved, sealing, { tree, evidence });
    }
  }
  tree.end();
  return isEmpty ? undefined : conclusionOf(tree, evidence);
}

/** As an evaluation has them: core records the root's input before it charges it, so that alone can be over the limit. */
function ceilingsOf({ input, limits }: FoundRun["envelope"]) {
  return ceilingsFor(Math.max(limits.maxBytes, Buffer.byteLength(encodeJson(input, Infinity))));
}

async function openDiscovery({ sealed, ...operation }: SavedOperation, sealing: FrameSealing) {
  if (operation.position !== 0 || operation.name !== stepNameForm.discovery) {
    throw new ReplayError("The saved steps do not begin with the run's discovery");
  }
  await openFrame(sealed, { kind: "discovery", path: "0", operation }, sealing);
}

interface Findings {
  readonly tree: CallTree;
  readonly evidence: Evidence;
}

async function addStep({ sealed, ...operation }: SavedOperation, sealing: FrameSealing, { tree, evidence }: Findings) {
  const { position, name } = operation;
  const step = namedStep(position, name);
  const { path } = step;
  const body = await openFrame(sealed, { kind: kinds[step.tag], path, operation }, sealing);
  const isSuccess = "status" in body && body.status === "succeeded";
  tree.add({ position, step, isRefused: "timeRefusal" in body, isSuccess });
  noteStop(body, reason => {
    evidence.note(reason, { position, path });
  });
}

/** Note what a step's body says of a time that was over or of a call that was cancelled. */
function noteStop(body: StepBody, note: (reason: InterruptionReason) => void) {
  if ("timeRefusal" in body) {
    note("time_refusal");
  }
  if (!("error" in body)) {
    return;
  }
  if ((body.status === "cancelled") !== (body.error === codes.cancelled)) {
    throw new RecordRefusal(refusalCodes.invalid, "a status that is not its code's");
  }
  if (body.error === codes.timeout) {
    note("timeout");
  }
  if (body.error === codes.cancelled) {
    note("cancellation");
  }
}

function conclusionOf(tree: CallTree, evidence: Evidence): SavedHistory {
  const interruption = evidence.strongest();
  // Nobody knows whether such a call was made, whatever was saved after it.
  const isComplete = tree.isClosed && interruption.reason !== "unanswered_call";
  if (isComplete && tree.hasGap) {
    throw new ReplayError("The saved steps of a run that has ended are not all there");
  }
  return { isComplete, interruption };
}
