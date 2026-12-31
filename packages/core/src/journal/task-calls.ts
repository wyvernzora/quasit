import { addAbortListener } from "node:events";

import type { BoundTask, BoundTool } from "../bind/tools.js";
import { pinCall, type PinnedCall } from "../bind/pin.js";
import type { RunBudget } from "../budget/run.js";
import { refuseOversized } from "../call/child-scope.js";
import { hostRun } from "../call/dispatch.js";
import type { RunContext } from "../engine/run-setup.js";
import { codes, QuasitError } from "../errors.js";
import { executeTask, type TaskCall, type TaskCalls } from "../invocation/execute.js";
import type { JsonObject } from "../json.js";
import { testCall } from "../test-run/call.js";
import { describeTool } from "../tools/describe.js";

import { byteCharge } from "./byte-charge.js";
import { CallQueue, type PendingCall } from "./call-queue.js";
import { calledTask, taskFailure, unstarted } from "./called-task.js";
import { type Entered, openCall, type OpenedCall, type Sent } from "./open-call.js";
import { deliver, describeFailure, failedOutcome, failureOf } from "./outcome.js";
import type { CallOutcome } from "./port.js";
import { stopOf, unlessAborted } from "./replay.js";
import type { TimeBounds } from "./time.js";
import type { Turns } from "./turns.js";

/** What every task of an evaluation shares. */
export interface Evaluation {
  readonly turns: Turns;
  readonly context: RunContext;
  /** The host gives the run's clock. The time of a task is then one, from its entry on, whoever entered it. */
  readonly isTimed: boolean;
}

/** A task at its place in the call tree. */
interface PlacedTask {
  readonly path: string;
  readonly target: BoundTask;
  readonly budget: RunBudget;
}

/** A task that was entered, and so can call. */
interface Caller extends PlacedTask {
  /** Its recorded end. */
  readonly deadlineAt: number;
}

/** A task whose call is open, and what bounds its time. */
interface OpenedTask extends PlacedTask {
  readonly opened: OpenedCall;
  readonly bounds: TimeBounds;
  readonly queue: CallQueue;
  /** Called once an entry of the task that no earlier attempt had recorded is stored. */
  readonly onNewEntry?: () => void;
  /** Only the root ends without its driver. */
  readonly leaveDriver?: TaskCall["leaveDriver"];
}

/** Run a task and the calls it makes, to the end of all of it but a driver that it leaves. */
export function runTask(
  evaluation: Evaluation,
  { opened, bounds, queue, onNewEntry, leaveDriver, ...task }: OpenedTask,
  input: JsonObject,
) {
  const { turns, context, isTimed } = evaluation;
  const { path, target, budget } = task;
  const caller = { ...task, deadlineAt: bounds.callerEnd };
  const enter = async () => {
    const entered = await opened.enter(bounds);
    // As it is recorded, also if less is left: what is recorded of the tasks it calls is bounded by that.
    caller.deadlineAt = entered.deadlineAt;
    if (isTimed && entered.isSaved) {
      restoreTime(budget, entered);
    } else {
      budget.deadline.begin(entered.at);
    }
    freeWhenStopped(budget, () => {
      turns.resume(path);
    });
    // What is saved below a task that an earlier attempt entered is gone through and charged before its caller goes on.
    if (!entered.isSaved) {
      onNewEntry?.();
    }
    return isTimed && !entered.isSaved;
  };
  const calls = { ...taskCalls(evaluation, caller, queue), startedAt: opened.at, enter };
  turns.resume(path);
  return executeTask({ resolved: target, input, calls, ...(leaveDriver && { leaveDriver }) }, context, budget);
}

/**
 * Go on with the time of a task that an earlier attempt entered. The run can be over before what was recorded. A task
 * that had no time as it was entered never started, and does not now, whatever is still to be gone through.
 */
function restoreTime({ deadline }: RunBudget, { at, deadlineAt }: Entered) {
  if (at >= deadlineAt) {
    deadline.tighten(0);
  }
  deadline.restore(deadlineAt);
}

/** A driver that waits for a reply gets none any more once its task is stopped, and goes on to its end. */
function freeWhenStopped({ deadline: { signal } }: RunBudget, free: () => void) {
  addAbortListener(signal, () => {
    // The driver has the signal, and what the evaluation records of the stop comes from its reason.
    Object.freeze(signal.reason);
    free();
  });
}

/** Wait for all of `work`, also past its deadline, whose timer then stops. */
export async function toItsEnd({ deadline }: RunBudget, work: Promise<JsonObject>) {
  await deadline.observe(work).catch(() => undefined);
  return work;
}

/** A task's calls. Each takes its positions when it is issued, and is answered when it has its turn. */
function taskCalls(evaluation: Evaluation, caller: Caller, queue: CallQueue): TaskCalls {
  const { bindings } = caller.target;
  const { deadline } = caller.budget;
  const { signal } = deadline;
  let issued = 0;

  function issue(alias: string, args: JsonObject) {
    const bound = bindings.get(alias);
    if (signal.aborted) {
      return Promise.reject(ungranted(alias));
    }
    const path = [caller.path, issued++].join("/");
    return queue.add(
      bound ? grantedCall(evaluation, caller, path, { alias, bound, args }) : ungrantedCall(path, alias),
    );
  }

  return {
    tools: Array.from(bindings, describeTool),
    call(alias, args) {
      const reply = unlessAborted(issue(alias, args), signal, () => stopOf(deadline));
      // A task may drop a call's promise.
      reply.catch(() => undefined);
      return reply;
    },
    drained() {
      if (!signal.aborted) {
        queue.reportDrained();
      }
    },
    drain: () => queue.drain(),
  };
}

const ungranted = (alias: string) => new QuasitError(codes.tool, "Tool not granted: " + alias);

/** It has no position in the journal, but its refusal waits for its turn, as any reply does. */
function ungrantedCall(path: string, alias: string): PendingCall {
  return { path, isSaved: true, answer: () => Promise.reject(ungranted(alias)), cancel: () => Promise.resolve() };
}

interface Request {
  readonly alias: string;
  readonly bound: BoundTool;
  readonly args: JsonObject;
}

function grantedCall(evaluation: Evaluation, caller: Caller, path: string, request: Request): PendingCall {
  const { target, run, stop, failure: refusal, ...sent } = admit(evaluation, caller, path, request);
  const { isSaved, end, close } = openCall(evaluation.turns, path, target, { ...sent, alias: request.alias });
  const failure = () => refusal ?? unstarted(caller.budget);
  let hasTurn = false;
  const closeNow = (take: NonNullable<typeof close>) => {
    const outcome = hasTurn && stop ? stop() : failedOutcome(failure());
    take(outcome);
    return outcome;
  };
  return {
    path,
    isSaved,
    answer: async leave => {
      hasTurn = true;
      return deliver(await end(opened => run(opened, leave)));
    },
    cancel: () => end(() => Promise.reject(failure())),
    ...(close && { stop: () => closeNow(close) }),
  };
}

/** What a call sends and what it does in its turn. */
interface Admitted extends Omit<Sent, "alias"> {
  readonly target: BoundTool;
  readonly run: (opened: OpenedCall, leave: () => void) => Promise<JsonObject>;
  /** How a task that had its turn ended, which this stops. */
  readonly stop?: () => CallOutcome;
  /** Of a call that was refused. */
  readonly failure?: QuasitError;
}

/** Charge the call, and work out what its target would receive, or why it is refused, in the served engine's order. */
function admit(evaluation: Evaluation, caller: Caller, path: string, { alias, bound, args }: Request): Admitted {
  const { budget } = caller;
  const { charge, chargedBytes } = byteCharge();
  let target = bound;
  try {
    budget.reserveCall();
    const call = { alias, ...testCall(pinCall(bound, args), evaluation.context.modes) };
    target = call.target;
    charge(budget, call.input.bytes);
    return (
      oversized(call, chargedBytes()) ?? {
        target,
        input: call.input.data,
        ...(call.pinConflict && { pinConflict: true as const }),
        ...runCall(evaluation, caller, path, call),
      }
    );
  } catch (error) {
    const failure = failureOf(error);
    return {
      target,
      refusal: { ...describeFailure(failure), chargedBytes: chargedBytes() },
      ...refused(failure),
    };
  }
}

const refused = (failure: QuasitError) => ({ failure, run: () => Promise.reject(failure) });

type AdmittedCall = PinnedCall & { readonly alias: string };

/** The refusal of an input that its target's own limit cannot hold. A task's caller is told only that the task failed. */
function oversized({ alias, target, input }: AdmittedCall, chargedBytes: number) {
  try {
    refuseOversized(alias, target, input, { record: undefined, track: () => undefined });
    return undefined;
  } catch (error) {
    const refusal = { error: codes.limit, message: "Exceeded maxBytes", chargedBytes };
    return { target, refusal, ...refused(failureOf(error)) };
  }
}

function runCall(evaluation: Evaluation, caller: Caller, path: string, { alias, target, input }: AdmittedCall) {
  const { budget } = caller;
  if (!("task" in target)) {
    const { charge, chargedBytes } = byteCharge();
    // An answered task has an account of its own, which its input was charged to as well.
    const ownRoom = (target.limits?.maxBytes ?? Infinity) - input.bytes;
    const debit = (bytes: number) => budget.debit("maxBytes", bytes) && bytes <= ownRoom;
    return {
      run: ({ at }: OpenedCall) =>
        hostRun({ budget, onUncertainEffect: undefined, charge, issued: { path, at } }, alias, target, input)(),
      answer: { chargedBytes, debit },
    };
  }
  const { limits } = target.task.manifest;
  const { begin, leaveInTime, stop } = calledTask(alias, budget.deadline);
  const run = async (opened: OpenedCall, leave: () => void) => {
    try {
      const { turns, isTimed } = evaluation;
      const history = isTimed ? turns.replay.historyOf(path) : undefined;
      const scope = budget.child(limits, input.bytes, { beginsLater: isTimed, history });
      const queue = new CallQueue(path, turns);
      begin(scope.deadline, queue);
      const onNewEntry = () => {
        leaveInTime(scope.deadline, leave);
      };
      const bounds = { timeoutMs: limits?.timeoutMs ?? Infinity, callerEnd: caller.deadlineAt };
      const task = { path, target, budget: scope, opened, bounds, queue, onNewEntry };
      return await toItsEnd(scope, runTask(evaluation, task, input.data));
    } catch (error) {
      throw taskFailure(alias, error);
    }
  };
  return { run, stop };
}
