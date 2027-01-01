import type { BoundTask } from "../bind/tools.js";
import type { Execution } from "../task/driver.js";
import type { TaskManifest } from "../task/manifest.js";
import { dispatcher } from "../call/dispatch.js";
import { codes, QuasitError } from "../errors.js";
import type { JsonObject } from "../json.js";
import { notify } from "../notify.js";
import type { RunBudget } from "../budget/run.js";
import type { RunContext } from "../engine/run-setup.js";
import { failureCode } from "../engine/run-error.js";
import type { InvocationTrace } from "../history/record.js";
import { snapshotJson } from "../snapshot-json.js";
import type { TokenUsage } from "../token-usage.js";

import type { Invocation } from "./interface.js";

export interface TaskCall {
  readonly resolved: BoundTask;
  readonly input: JsonObject;
  /** How the task's calls are made, when a journal answers them. */
  readonly calls?: TaskCalls;
  /**
   * Gets what is left of the driver, which resolves once that has ended and was disposed. The task then ends without it,
   * as soon as its outcome is known and its calls have ended. A stop of its deadline is its outcome though the driver
   * ignores it.
   */
  readonly leaveDriver?: (ended: Promise<void>) => void;
}

export interface Spending {
  readonly reserved: () => void;
  readonly used: (usage: TokenUsage) => void;
}

export interface TaskCalls extends Pick<Invocation, "tools" | "call" | "ask" | "drained" | "startedAt"> {
  /** Notes what the request under way uses, which a repeated evaluation takes again. */
  readonly spending?: Spending;
  /**
   * Resolves once the time of the task has begun, with whether that is one time for all that follows. Otherwise its
   * deadline is restarted once the driver is opened. The task may have been stopped by then.
   */
  enter?(): Promise<boolean>;
  /** Resolves once every call of the task has ended, or was left to end by itself. */
  drain(): Promise<unknown>;
}

export async function executeTask(
  { resolved, input, calls: own, leaveDriver }: TaskCall,
  options: RunContext,
  budget: RunBudget,
  trace?: InvocationTrace,
): Promise<JsonObject> {
  const { deadline } = budget;
  const calls: TaskCalls = own ?? dispatchCalls(resolved, options, budget, trace);
  const lifetime = { disposed: false };
  const driving: Driving = {};
  try {
    acceptInput(resolved, input);
    const invocation = invocationHandle({ budget, deadline, calls, trace, options, lifetime });
    // Also past the deadline, so that the task's steps do not depend on the moment its time ran out.
    const hasOneTime = calls.enter ? await calls.enter() : false;
    driving.output = drive(driving, { resolved, input, invocation, hasOneTime }, budget);
    return await (leaveDriver ? Promise.race([driving.output, deadline.stopped()]) : driving.output);
  } catch (error) {
    // What the driver came to was taken where it came.
    throw driving.output ? error : takeFailure(deadline, error);
  } finally {
    await calls.drain();
    const ended = endDriver(driving, options).finally(() => {
      // A cancelled provider may account for its last request while the session closes.
      lifetime.disposed = true;
    });
    if (leaveDriver) {
      leaveDriver(ended);
    } else {
      await ended;
    }
  }
}

/** What a task has of its driver so far. */
interface Driving {
  output?: Promise<JsonObject>;
  execution?: Execution;
}

interface DrivenTask extends Pick<TaskCall, "resolved" | "input"> {
  readonly invocation: Invocation;
  readonly hasOneTime: boolean;
}

/** Open the driver and run the task, to the output that it is accepted with. */
async function drive(driving: Driving, { resolved, input, invocation, hasOneTime }: DrivenTask, budget: RunBudget) {
  const { driver, task } = resolved;
  const { deadline } = budget;
  try {
    // With nothing awaited before the driver is opened, since a stop can come at any moment until then.
    deadline.check();
    const execution = await driver.open(task.artifact, contractOf(task.manifest), invocation);
    driving.execution = execution;
    if (!hasOneTime) {
      // Time spent opening, for example waiting for a free session, does not count against the task's own timeout.
      deadline.restart();
    }
    deadline.check();
    const result = await execution.run(input);
    return acceptOutput(resolved, result, budget);
  } catch (error) {
    // Here, since whatever the driver does next must find its task ended.
    throw takeFailure(deadline, error);
  }
}

/** Wait until the driver has ended, however late, and dispose what it opened. Never rejects. */
async function endDriver(driving: Driving, { onCleanupError }: RunContext) {
  await Promise.allSettled([driving.output]);
  try {
    await driving.execution?.dispose();
  } catch (error) {
    notify(onCleanupError, error);
  }
}

interface HandleScope {
  readonly budget: RunBudget;
  readonly deadline: RunBudget["deadline"];
  readonly calls: TaskCalls;
  readonly trace: InvocationTrace | undefined;
  readonly options: RunContext;
  readonly lifetime: { readonly disposed: boolean };
}

function invocationHandle({ budget, deadline, calls, trace, options, lifetime }: HandleScope): Invocation {
  return {
    signal: deadline.signal,
    ...(calls.startedAt !== undefined && { startedAt: calls.startedAt }),
    get limits() {
      return Object.freeze(budget.remaining());
    },
    tools: calls.tools,
    call: calls.call,
    ...(calls.drained && { drained: calls.drained }),
    ...(calls.ask && { ask: calls.ask }),
    ...(trace?.recordMessage && {
      recordMessage(message) {
        if (!lifetime.disposed && !deadline.signal.aborted) {
          trace.recordMessage?.(message);
        }
      },
    }),
    reserveModelRequest: () => {
      budget.reserveModelRequest(calls.spending?.reserved);
    },
    emit(event) {
      if (lifetime.disposed || (deadline.signal.aborted && event.type !== "usage")) {
        return;
      }
      trace?.emit(event);
      if (event.type === "usage") {
        calls.spending?.used(event.usage);
        chargeUsage(event.usage, budget, options);
        return;
      }
      if (event.type === "progress") {
        budget.charge("maxBytes", Buffer.byteLength(event.text));
      }
      notify(options.onEvent, event);
    },
  };
}

function chargeUsage(usage: TokenUsage, budget: RunBudget, { onEvent }: RunContext) {
  try {
    budget.usage(usage);
  } finally {
    notify(onEvent, { type: "usage", usage: { ...usage } });
  }
}

function acceptInput({ input: accepts, task }: BoundTask, input: JsonObject) {
  if (!accepts(input)) {
    throw new QuasitError(codes.invalid, "Invalid input for " + task.manifest.name);
  }
}

const contractOf = ({ name, description, input, output }: TaskManifest) => ({ name, description, input, output });

function acceptOutput(resolved: BoundTask, result: JsonObject, budget: RunBudget) {
  const { deadline } = budget;
  deadline.check();
  const output = snapshotJson(result);
  budget.charge("maxBytes", output.bytes);
  if (!resolved.output(output.data)) {
    throw new QuasitError(codes.invalid, "Invalid output for " + resolved.task.manifest.name);
  }
  deadline.check();
  deadline.finish({ value: output.data });
  return output.data;
}

/** End the task with what the error says now, since a driver can change its own later. A stop comes before it. */
function takeFailure(deadline: RunBudget["deadline"], error: unknown) {
  deadline.check();
  const failure = new QuasitError(failureCode(error), "Task invocation failed", { cause: error });
  deadline.finish({ error: failure });
  return failure;
}

function dispatchCalls(
  resolved: BoundTask,
  options: RunContext,
  budget: RunBudget,
  trace: InvocationTrace | undefined,
) {
  return dispatcher({ bindings: resolved.bindings, budget, trace }, options, (target, args, child, nested) =>
    executeTask({ resolved: target, input: args }, options, child, nested),
  );
}
