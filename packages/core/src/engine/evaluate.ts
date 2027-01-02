import type { EdgeDecorator } from "../bind/tools.js";
import { ceilingsOf, limitsFor } from "../budget/limits.js";
import type { Clock, Counting } from "../budget/deadline.js";
import { RunBudget } from "../budget/run.js";
import { codes, QuasitError } from "../errors.js";
import { CallQueue } from "../journal/call-queue.js";
import { openCall, type OpenedCall } from "../journal/open-call.js";
import { deliver } from "../journal/outcome.js";
import type { Journal } from "../journal/port.js";
import { Replay } from "../journal/replay.js";
import { runTask, toItsEnd } from "../journal/task-calls.js";
import type { PastWait } from "../journal/time.js";
import { Turns } from "../journal/turns.js";
import type { JsonObject } from "../json.js";
import { snapshotJson } from "../snapshot-json.js";
import { resolveTask } from "../task/resolve.js";
import { callModes } from "../test-run/plan.js";
import { bindRun } from "../tools/discover.js";

import type { EngineOptions, InvokeOptions } from "./interface.js";
import { failureCode } from "./run-error.js";
import { engineTools } from "./run-setup.js";

/** What a run is evaluated with. An evaluation closes none of the drivers. */
export type EvaluationHost = Pick<
  EngineOptions,
  "tasks" | "drivers" | "tools" | "sources" | "policy" | "limits" | "onCleanupError"
> & {
  /**
   * Called once for each binding that the policy granted of a host tool, those that no call will use included. A saved
   * or refused call, and one that the test plan answers, does not execute what it answers. A tool that a test run bound
   * without its source is never passed to it.
   */
  readonly decorateEdge?: EdgeDecorator;
};

/** The time of a run, in whole milliseconds. */
export interface EvaluationClock extends Clock {
  /** Since the epoch, by the clock from which the journal takes the time of each step. It never goes back. */
  readonly now: () => number;
  /** When the time of the run is over by `now`. */
  readonly endsAt: number;
  /**
   * The waits that the run went through so far. None is taken from the time of a task that it was inside of. What is
   * recorded after a wait depends on it, so a later evaluation has to be given the same ones, and any that came since.
   */
  readonly waits?: readonly PastWait[];
}

export interface EvaluatedRun extends Pick<InvokeOptions, "test"> {
  /** Stops the evaluation. It gives a call that this cuts off no outcome. */
  readonly signal?: AbortSignal;
  /**
   * When the time of the run is over, in whole milliseconds since the epoch. It bounds what the evaluation that enters
   * the root records of its time. With a `clock` it also ends the run, and without one it stops nothing. By default the
   * root's time is bounded by its own limit, and by `clock.endsAt` if there is one.
   */
  readonly deadlineAt?: number;
  /**
   * With it, each task has one time, in which its entry is stored, its driver is opened and the task runs. The root's
   * counts from when its account is made and is over at the earlier of `clock.endsAt` and `deadlineAt` at the latest, a
   * called task's counts from its entry, and neither goes past the end of a task above. A task that an earlier attempt
   * entered is over at the end that was recorded then, moved by the `clock.waits` inside of it, or sooner, but not
   * before all that is saved was gone through.
   * Until such a task is entered again its time does not count at all, so a root whose tools are never listed is ended
   * only by `signal`. Without a clock, a task's time counts from when its account was made, and again once its driver was
   * opened.
   */
  readonly clock?: EvaluationClock;
  readonly task: string;
  readonly input: JsonObject;
}

export interface EvaluationHandle {
  /**
   * What whoever waits for the run may be told first. It ends as `result` does, or before that with a `timeout` as soon
   * as the root's time is over while the root still goes on, whatever holds its driver or its calls. That is no outcome
   * of the run: `result` can still reject with a failure of the journal or a `ReplayError`. So nothing may be stored,
   * released or taken up on it.
   */
  readonly response: Promise<JsonObject>;
  /**
   * The outcome of the run: the root task's output once its close is recorded and all that the journal holds is matched.
   * Rejects with a `QuasitError` when the run fails, with a `ReplayError` when it is not the evaluation its journal holds,
   * and with the journal's own error when that fails. The last two, and `signal`, make it reject at once, while tasks and
   * tools may still be stopping, and the first of them is kept whatever comes after it. The rejection by `signal` has the
   * code `cancelled` and is no outcome of the run.
   *
   * A task's deadline aborts its signal, and so does going over its `maxBytes`, `maxTokens` or `maxModelRequests`. Any
   * other limit only refuses a call. The root is closed after such a stop, or after it has returned or failed, once all
   * its calls have ended, and that does not wait for its driver. An output or a failure that came in time stays the
   * outcome however long this takes.
   *
   * A caller hears at once that the time of a task it called is over, and may go on while that task still stops. What
   * the caller then does is stored only after the close of that task and all below it, and it begins no call before that
   * task has ended, was disposed and is closed. A task that ends otherwise, or that an earlier attempt had
   * entered, holds its caller until its driver has ended. A tool that ignores its signal holds `result`. The host's own
   * limit on a run is what ends such a run.
   */
  readonly result: Promise<JsonObject>;
  /** Resolves once every driver has ended and was disposed and no tool runs any more, never before `result` settles. Never rejects. */
  readonly settled: Promise<void>;
}

/** Gets the timeout if the root's time is over and it had neither returned nor failed. */
type GiveNotice = (timeout: QuasitError) => void;

/** Evaluate a run against its journal: what the journal holds is answered from it, and the rest is done and recorded. */
export function evaluateRun(host: EvaluationHost, run: EvaluatedRun, journal: Journal): EvaluationHandle {
  const replay = new Replay(journal, run.signal);
  const notice = Promise.withResolvers<never>();
  const turns = new Turns(replay);
  const evaluation = evaluateRoot(host, run, turns, notice.reject);
  const result = replay.conclude(evaluation);
  const response = Promise.race([result, notice.promise]);
  // A host may wait for the result alone.
  response.catch(() => undefined);
  const settled = Promise.allSettled([result, evaluation]).then(() => turns.leftEnded());
  return { response, result, settled };
}

/** All that is told of a failure of the root. */
const failed = ({ task }: EvaluatedRun, error: unknown) => new QuasitError(failureCode(error), "Task failed: " + task);

/** How the root's time is counted, which has to be known before anything can look at it. */
function timeOf({ clock, deadlineAt = Infinity }: EvaluatedRun, replay: Replay, path: string): Counting {
  if (!clock) {
    return {};
  }
  const endsAt = Math.min(clock.endsAt, deadlineAt);
  return { clock, endsAt, beginsLater: replay.holds("enter", path), history: replay.historyOf(path) };
}

/** Find the root's task. `bind` charges its input and binds its tools, which can take some of its time. */
async function findRoot(host: EvaluationHost, run: EvaluatedRun) {
  const { data, bytes } = snapshotJson(run.input);
  const tools = engineTools(host.tools ?? [], host.sources ?? [])({});
  // Read once, since a getter could answer the check and the use differently.
  const { test } = run;
  const modes = test === undefined ? undefined : callModes(test, "exact");
  const { tasks } = await host.tasks.snapshot();
  const drivers = new Map(Object.entries(host.drivers));
  const resolve = (name: string) => resolveTask(tasks, drivers, name);
  const root = resolve(run.task);
  const { policy, decorateEdge } = host;

  async function bind(budget: RunBudget) {
    try {
      budget.tighten(root.task.manifest.limits);
      budget.charge("maxBytes", bytes);
      return await bindRun(root, { tasks, ...tools, modes, resolve, policy, decorateEdge }, budget.deadline);
    } catch (error) {
      // A busy process may not have noticed yet that the time was over before this failed.
      budget.deadline.check();
      throw error;
    }
  }
  return { root, data, modes, bind };
}

async function evaluateRoot(host: EvaluationHost, run: EvaluatedRun, turns: Turns, giveNotice: GiveNotice) {
  const { replay } = turns;
  const { root, data, modes, bind } = await findRoot(host, run);
  const path = "0";
  const evaluation = {
    turns,
    context: { modes, onCleanupError: host.onCleanupError },
    isTimed: run.clock !== undefined,
    waits: run.clock?.waits ?? [],
  };

  async function runRoot(budget: RunBudget, opened: OpenedCall, timeoutMs: number) {
    const target = await bind(budget);
    const callerEnd = run.deadlineAt ?? Number.MAX_SAFE_INTEGER;
    const bounds = { timeoutMs, callerEnd };
    const leaveDriver = (ended: Promise<void>) => {
      turns.leave(ended);
    };
    const queue = new CallQueue(path, turns);
    return runTask(evaluation, { path, target, budget, opened, bounds, queue, leaveDriver }, data);
  }

  const { end } = openCall(turns, path, root, { input: data });
  const outcome = await end(async opened => {
    try {
      const ceilings = ceilingsOf(host.limits)();
      // Before the budget, which starts a timer that nothing would stop.
      const { timeoutMs } = limitsFor(root.task.manifest.limits, ceilings);
      const budget = new RunBudget(ceilings, replay.signal, undefined, timeOf(run, replay, path));
      budget.deadline.stopped().catch((error: unknown) => {
        if (failureCode(error) === codes.timeout) {
          giveNotice(failed(run, error));
        }
      });
      return await toItsEnd(budget, runRoot(budget, opened, timeoutMs));
    } catch (error) {
      throw failed(run, error);
    }
  });
  // Its close has its position now, which was the last.
  replay.expectAllMatched();
  return deliver(outcome);
}
