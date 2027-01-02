import { isDeepStrictEqual } from "node:util";

import type { AutomationMove } from "../../../store/saved/operations/generations.js";
import { automationChange } from "../../changes/automation.js";
import { failureTaskState } from "../effect/failure-task.js";
import { type Blocker, distinct } from "../effect/reach.js";
import type { Situation } from "../effect/situation.js";
import { type Fault, type Started, type AutomationState, automationState } from "../effect/automation.js";

import type { Rejection } from "./rejection.js";

/** What has to be found valid before the change: everything that an automation or the failure task reaches anew. */
export interface Checked {
  /** Null for the failure task. */
  readonly automationId: string | null;
  readonly taskIds: readonly string[];
}

/** What a change does to the automations and to the failure task. */
export interface Judgement {
  readonly moves: readonly AutomationMove[];
  /** What is broken by the change, which only a restriction may do. */
  readonly broken: readonly Rejection[];
  readonly unchecked: readonly Checked[];
  /**
   * The enabled automations, and null for the failure task, that cannot start anything afterwards, could they before or
   * not, with their first blockers.
   */
  readonly blocked: readonly { readonly automationId: string | null; readonly blockers: readonly Blocker[] }[];
}

/** What something started by the settings comes to on both sides of the change. */
interface Compared {
  readonly automationId: string | null;
  /** Nothing where it was not started before, so that all of it is new. */
  readonly before: Started | undefined;
  readonly after: Started;
}

/** As many as are told of one automation. */
const maxBlockers = 10;

const blockersOf = (faults: readonly Fault[]) => distinct(faults.map(({ blocker }) => blocker));

/**
 * What is wrong with a task until it is prepared, or until a server has other built-in tools. Nobody decides anything
 * when that ends, so nobody would check then what was changed meanwhile.
 */
const passing: ReadonlySet<string> = new Set(["unprepared_task", "broken_link"]);

/**
 * Anything wrong with what is new, and only what was not wrong before with what stays. What is blocked only for now
 * stays as it is: it may lead nowhere else, and be handed nothing else, until it can be checked.
 */
function brokenBy({ automationId, before, after }: Compared): Rejection[] {
  const isSame = before?.given === after.given && isDeepStrictEqual(before.reach, after.reach);
  const isKnown = (fault: Fault) =>
    (isSame || !passing.has(fault.blocker.code)) && before?.faults.some(one => isDeepStrictEqual(one, fault));
  return blockersOf(after.faults.filter(fault => !isKnown(fault))).map(blocker => ({ ...blocker, automationId }));
}

/**
 * Nothing for what worked before and reaches the same, and nothing for what stays blocked: whichever change ends that
 * has it checked, and where it can end without one, nothing was changed meanwhile.
 */
function uncheckedIn({ automationId, before, after }: Compared): Checked[] {
  const isKnown = before?.faults.length === 0 && isDeepStrictEqual(before.reach, after.reach);
  return after.faults.length > 0 || isKnown ? [] : [{ automationId, taskIds: after.taskIds }];
}

function moveOf(automationId: string, before?: AutomationState, after?: AutomationState): AutomationMove[] {
  const change = automationChange(before?.effective, after?.effective);
  return change.action || change.timer ? [{ automationId, isNew: !before, ...change, retired: !after }] : [];
}

const statesIn = (situation: Situation) =>
  new Map<string, AutomationState>(
    situation.settings.automations.map(automation => [automation.id, automationState(situation, automation)]),
  );

type States = ReturnType<typeof statesIn>;

const startedIn = (states: States, automationId: string) => {
  const found = states.get(automationId);
  return found?.effective.enabled ? found : undefined;
};

function comparedAutomations(before: States, after: States): Compared[] {
  return [...after.keys()].flatMap((automationId): Compared[] => {
    const started = startedIn(after, automationId);
    return started ? [{ automationId, before: startedIn(before, automationId), after: started }] : [];
  });
}

/** The failure task is started by the settings too, but by no automation. */
function comparedFailureTask(before: Situation, after: Situation): Compared[] {
  const was = before.settings.server.failureTaskId;
  const is = after.settings.server.failureTaskId;
  if (is === null) {
    return [];
  }
  return [
    {
      automationId: null,
      before: was === is ? failureTaskState(before, is) : undefined,
      after: failureTaskState(after, is),
    },
  ];
}

export function judge(before: Situation, after: Situation): Judgement {
  const earlier = statesIn(before);
  const later = statesIn(after);
  const compared = [...comparedAutomations(earlier, later), ...comparedFailureTask(before, after)];
  const ids = new Set([...earlier.keys(), ...later.keys()]);
  return {
    moves: [...ids].flatMap(id => moveOf(id, earlier.get(id), later.get(id))),
    broken: compared.flatMap(brokenBy),
    unchecked: compared.flatMap(uncheckedIn),
    blocked: compared.flatMap(({ automationId, after: { faults } }) =>
      faults.length > 0 ? [{ automationId, blockers: blockersOf(faults).slice(0, maxBlockers) }] : [],
    ),
  };
}
