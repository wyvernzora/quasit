import { codes, ReplayError } from "@quasit/core";

import type { FoundInterruption, InterruptionReason } from "../../store/interruptions/store.js";
import type { FrameBodies } from "../frames/kinds.js";
import { type FrameSealing, openFrame } from "../frames/seal.js";
import { stepNameForm } from "../journal/open.js";
import { type SavedOperation, savedOperations } from "../journal/saved-steps.js";
import type { Reading } from "../patient-read.js";
import { operationReader } from "../private/receipts.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";
import { stepTags } from "../step-name.js";

import { Evidence } from "./evidence.js";
import { ceilingsOf, type FoundRun, type RootClose, rootCheck } from "./root.js";
import { namedStep } from "./scan.js";
import { CallTree, rootPath } from "./tree.js";

/** What the saved steps of a run show, all of which were read and are its own. */
export interface SavedHistory {
  /** How the root ended, if it did and nothing of the run is missing. */
  readonly close: RootClose | undefined;
  /** Why the run is interrupted if there is no such end. */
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
 * for its record, or a `ReplayError` for its place among the others. Of the bodies only the root's end is kept.
 */
export async function savedHistory(run: FoundRun, reading: Reading) {
  const { id, keys, envelope } = run;
  const sealing = { keys, lineage: id, maxBytes: ceilingsOf(envelope).frame };
  const evidence = new Evidence();
  const findings = { tree: new CallTree(evidence), evidence, root: rootCheck(run), checkReceipt: operationReader() };
  let isEmpty = true;
  let close: RootClose | undefined;
  for await (const saved of savedOperations(id, reading)) {
    if (isEmpty) {
      isEmpty = false;
      await openDiscovery(saved, sealing);
    } else {
      close = await addStep(saved, sealing, findings);
    }
  }
  findings.tree.end();
  return isEmpty ? undefined : conclusionOf(findings, close);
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
  readonly root: ReturnType<typeof rootCheck>;
  readonly checkReceipt: ReturnType<typeof operationReader>;
}

/** Answers the end of the root if it is that, after which there can be no other step. */
async function addStep({ sealed, ...operation }: SavedOperation, sealing: FrameSealing, findings: Findings) {
  const { position, name } = operation;
  const { tree, evidence, root, checkReceipt } = findings;
  const step = namedStep(position, name);
  const { path } = step;
  const body = await openFrame(sealed, { kind: kinds[step.tag], path, operation }, sealing);
  const isSuccess = "status" in body && body.status === "succeeded";
  tree.add({ position, step, isRefused: "timeRefusal" in body, isSuccess });
  checkReceipt({ position, step, body });
  noteStop(body, reason => {
    evidence.note(reason, { position, path });
  });
  return path === rootPath ? checkRoot(root, name, body) : undefined;
}

/** An open and an entry share the name's digest, and the tree has checked that of the entry. */
function checkRoot(root: Findings["root"], name: string, body: StepBody) {
  if ("driver" in body) {
    root.checkOpen(name);
  }
  if (!("status" in body)) {
    return undefined;
  }
  root.checkClose(name, body);
  return body;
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

function conclusionOf({ tree, evidence }: Findings, close: RootClose | undefined): SavedHistory {
  const interruption = evidence.strongest();
  // Nobody knows whether such a call was made, whatever was saved after it.
  if (!close || interruption.reason === "unanswered_call") {
    return { close: undefined, interruption };
  }
  if (tree.hasGap) {
    throw new ReplayError("The saved steps of a run that has ended are not all there");
  }
  return { close, interruption };
}
