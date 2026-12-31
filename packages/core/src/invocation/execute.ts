import type { BoundTask } from "../bind/tools.js";
import type { Execution } from "../task/driver.js";
import type { TaskManifest } from "../task/manifest.js";
import { dispatcher } from "../call/dispatch.js";
import { codes, QuasitError } from "../errors.js";
import type { JsonObject } from "../json.js";
import { notify } from "../notify.js";
import type { RunBudget } from "../budget/run.js";
import type { RunContext } from "../engine/run-setup.js";
import type { InvocationTrace } from "../history/record.js";
import { snapshotJson } from "../snapshot-json.js";

import type { Invocation } from "./interface.js";

export interface TaskCall {
  readonly resolved: BoundTask;
  readonly input: JsonObject;
  /** How the task's calls are made, when a journal answers them. */
  readonly calls?: TaskCalls;
}

export interface TaskCalls extends Pick<Invocation, "tools" | "call" | "drained" | "startedAt"> {
  /**
   * Resolves once the time of the task has begun, with whether that is one time for all that follows. Otherwise its
   * deadline is restarted once the driver is opened. The task may have been stopped by then.
   */
  enter?(): Promise<boolean>;
  /** Resolves once every call of the task has ended. */
  drain(): Promise<unknown>;
}

export async function executeTask(
  { resolved, input, calls: own }: TaskCall,
  options: RunContext,
  budget: RunBudget,
  trace?: InvocationTrace,
): Promise<JsonObject> {
  const { driver, task } = resolved;
  const { deadline } = budget;
  const calls: TaskCalls = own ?? dispatchCalls(resolved, options, budget, trace);
  let execution: Execution | undefined;
  let hasOneTime = false;
  const lifetime = { disposed: false };
  try {
    acceptInput(resolved, input);
    const invocation = invocationHandle({ budget, deadline, calls, trace, options, lifetime });
    if (calls.enter) {
      // Also past the deadline, so that the task's steps do not depend on the moment its time ran out.
      hasOneTime = await calls.enter();
    }
    // With nothing awaited before the driver is opened, since a stop can come at any moment until then.
    deadline.check();
    execution = await driver.open(task.artifact, contractOf(task.manifest), invocation);
    if (!hasOneTime) {
      // Time spent opening, for example waiting for a free session, does not count against the task's own timeout.
      deadline.restart();
    }
    deadline.check();
    const result = await execution.run(input);
    return acceptOutput(resolved, result, budget);
  } catch (error) {
    deadline.check();
    throw failTask(deadline, error);
  } finally {
    await calls.drain();
    try {
      await execution?.dispose();
    } catch (error) {
      notify(options.onCleanupError, error);
    } finally {
      // A cancelled provider may account for its last request while the session closes.
      lifetime.disposed = true;
    }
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
    ...(trace?.recordMessage && {
      recordMessage(message) {
        if (!lifetime.disposed && !deadline.signal.aborted) {
          trace.recordMessage?.(message);
        }
      },
    }),
    reserveModelRequest: () => {
      budget.reserveModelRequest();
    },
    emit(event) {
      if (lifetime.disposed || (deadline.signal.aborted && event.type !== "usage")) {
        return;
      }
      trace?.emit(event);
      if (event.type === "usage") {
        try {
          budget.usage(event.usage);
        } finally {
          notify(options.onEvent, { type: "usage", usage: { ...event.usage } });
        }
        return;
      }
      if (event.type === "progress") {
        budget.charge("maxBytes", Buffer.byteLength(event.text));
      }
      notify(options.onEvent, event);
    },
  };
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

function failTask(deadline: RunBudget["deadline"], error: unknown) {
  const failure =
    error instanceof QuasitError ? error : new QuasitError(codes.internal, "Task invocation failed", { cause: error });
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
