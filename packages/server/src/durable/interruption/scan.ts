import { ReplayError } from "@quasit/core";

import { stepNameForm } from "../journal/open.js";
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

/** Whether the two are the open and the result of one tool's call, which are saved side by side. */
export const isPair = (open: NamedStep, result: NamedStep) =>
  open.tag === stepTags.leafOpen &&
  result.tag === stepTags.leafResult &&
  open.path === result.path &&
  open.digest === result.digest;

export const unpaired = (position: number, { tag, path }: NamedStep) =>
  new ReplayError(
    `The saved steps do not pair a call with its result at position ${String(position)}: ${tag} of ${path}`,
  );
