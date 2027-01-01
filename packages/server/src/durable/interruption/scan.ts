import { ReplayError } from "@quasit/core";

import type { FrameBodies } from "../frames/kinds.js";
import { type FrameSealing, openFrame } from "../frames/seal.js";
import { stepNameForm } from "../journal/open.js";
import type { SavedOperation } from "../journal/saved-steps.js";
import { decodeStepName, type NamedStep, stepTags } from "../step-name.js";

/** The step of this name at a position after the discovery, whose name is refused here as any other's. */
export function namedStep(position: number, name: string): NamedStep {
  const step = decodeStepName(name);
  if (step?.epoch !== stepNameForm.epoch || step.protocol !== stepNameForm.protocol) {
    // Not the name, which can hold anything.
    throw new ReplayError(`The saved step ${String(position)} is not one of this server's`);
  }
  return step;
}

/** Open the first saved step of a run, which has to be its discovery. */
export async function openDiscovery({ sealed, ...operation }: SavedOperation, sealing: FrameSealing) {
  if (operation.position !== 0 || operation.name !== stepNameForm.discovery) {
    throw new ReplayError("The saved steps do not begin with the run's discovery");
  }
  return openFrame(sealed, { kind: "discovery", path: "0", operation }, sealing);
}

/** The kind of frame that a step of each tag keeps. */
const kinds = {
  [stepTags.taskOpen]: "open",
  [stepTags.taskEnter]: "enter",
  [stepTags.taskClose]: "close",
  [stepTags.leafOpen]: "open",
  [stepTags.leafResult]: "result",
  [stepTags.ask]: "ask",
  [stepTags.answer]: "answer",
} as const;

/** A saved step of a run that was opened for its own number, name and place. */
export interface OpenedStep {
  readonly position: number;
  readonly step: NamedStep;
  readonly body: FrameBodies[(typeof kinds)[keyof typeof kinds]];
}

/** Open a saved step at a position after the discovery. */
export async function openStep(saved: SavedOperation, sealing: FrameSealing): Promise<OpenedStep> {
  const { sealed, ...operation } = saved;
  const { position, name } = operation;
  const step = namedStep(position, name);
  const body = await openFrame(sealed, { kind: kinds[step.tag], path: step.path, operation }, sealing);
  return { position, step, body };
}

/** The tag of the step that is saved right after one of these. */
const ends: Partial<Record<NamedStep["tag"], NamedStep["tag"]>> = {
  [stepTags.leafOpen]: stepTags.leafResult,
  [stepTags.ask]: stepTags.answer,
};

/** Whether a step of this tag has its end right after it. */
export const isPaired = (tag: NamedStep["tag"]) => ends[tag] !== undefined;

/** Whether the two are the open and the result of one tool's call, or a request to a model and its answer. */
export const isPair = (open: NamedStep, result: NamedStep) =>
  isPaired(open.tag) && ends[open.tag] === result.tag && open.path === result.path && open.digest === result.digest;

export const unpaired = (position: number, { tag, path }: NamedStep) =>
  new ReplayError(
    `The saved steps do not pair a call with its result at position ${String(position)}: ${tag} of ${path}`,
  );
