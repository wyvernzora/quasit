import { ReplayError } from "@quasit/core";

import type { UnansweredCalls } from "../../store/interruptions/store.js";
import { maxNameBytes } from "../journal/ceilings.js";
import { pathPattern } from "../path.js";

/** What a step is to its call. A task's open, entry and close span the steps of its calls, a leaf's open and result are adjacent. */
export const stepTags = {
  taskOpen: "task-open",
  taskEnter: "task-enter",
  taskClose: "task-close",
  leafOpen: "leaf-open",
  leafResult: "leaf-result",
} as const;

/** The parts of a step's name, as they are in it. */
export interface NamedStep {
  readonly epoch: number;
  readonly protocol: number;
  readonly path: string;
  /** One of `stepTags`, or the step is refused. */
  readonly tag: string;
  /** Equal for the open of a leaf and its result. */
  readonly digest: string;
}

/** The form in which the server names a run's steps. */
export interface StepNameForm {
  /** The whole name of a run's first step. */
  readonly discovery: string;
  readonly epoch: number;
  readonly protocol: number;
  /** Nothing if the name does not have these parts. */
  readonly decode: (name: string) => NamedStep | undefined;
}

const pathRule = new RegExp(pathPattern);
const knownTags: ReadonlySet<string> = new Set(Object.values(stepTags));

/**
 * The leaf calls that a run's saved steps, by their number, show as opened without a result. Any of them may have been
 * made, so the run cannot go on. Nothing if there are none, whatever tasks are still open. Whether a call only reads,
 * is mocked or was refused makes no difference. Throws a `ReplayError` for steps that no attempt at a run can have
 * saved, also when a call among them has no result.
 */
export function unansweredCalls(names: ReadonlyMap<number, string>, form: StepNameForm): UnansweredCalls | undefined {
  const steps = decoded(names, form);
  const unanswered = [...steps].filter(([position, step]) => isUnanswered(steps, position, step));
  const [first] = unanswered.sort(([one], [other]) => one - other);
  return first && { position: first[0], path: first[1].path, count: unanswered.length };
}

/** The steps after the discovery. */
function decoded(names: ReadonlyMap<number, string>, form: StepNameForm) {
  if (names.size > 0 && names.get(0) !== form.discovery) {
    throw new ReplayError("The saved steps do not begin with the run's discovery");
  }
  const later = [...names].filter(([position]) => position !== 0);
  return new Map(later.map(([position, name]) => [position, stepOf(position, name, form)]));
}

function stepOf(position: number, name: string, { epoch, protocol, decode }: StepNameForm) {
  const step = decode(name);
  const isVersion = step?.epoch === epoch && step.protocol === protocol;
  if (!isPosition(position) || !isVersion || !isWellFormed(step)) {
    // Not the name, which can hold anything.
    throw new ReplayError(`The saved step ${String(position)} is not one of this server's`);
  }
  return step;
}

/** The largest number of a step that the library's column holds. */
const lastPosition = 2 ** 31 - 1;

const isPosition = (position: number) => Number.isInteger(position) && position > 0 && position <= lastPosition;

const isWellFormed = ({ path, tag, digest }: NamedStep) =>
  path.length <= maxNameBytes && pathRule.test(path) && knownTags.has(tag) && digest.length > 0;

/** Whether the step opens a leaf whose result is not saved. Refuses a leaf's open or result beside anything but the other. */
function isUnanswered(steps: ReadonlyMap<number, NamedStep>, position: number, step: NamedStep) {
  if (step.tag === stepTags.leafResult && !isPair(steps.get(position - 1), step)) {
    throw unpaired(position, step);
  }
  if (step.tag !== stepTags.leafOpen) {
    return false;
  }
  const result = steps.get(position + 1);
  if (result && !isPair(step, result)) {
    throw unpaired(position, step);
  }
  return !result;
}

const isPair = (open: NamedStep | undefined, result: NamedStep) =>
  open?.tag === stepTags.leafOpen &&
  result.tag === stepTags.leafResult &&
  open.path === result.path &&
  open.digest === result.digest;

const unpaired = (position: number, { tag, path }: NamedStep) =>
  new ReplayError(
    `The saved steps do not pair a call with its result at position ${String(position)}: ${tag} of ${path}`,
  );
