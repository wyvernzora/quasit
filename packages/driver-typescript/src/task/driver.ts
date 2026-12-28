import { codes, QuasitError, type TaskDriver, type Execution, type JsonObject } from "@quasit/core";

import type { SandboxOptions } from "../sandbox/options.js";

import { runTask, type TaskRun } from "./run.js";

/** Version 1 carries ESM that `typescriptTask` compiled at load. Only the task format needs a compiler. */
export function createTypeScriptDriver(limits: SandboxOptions["limits"] = {}): TaskDriver {
  const ceilings = { ...limits };
  const executions = new Set<Execution>();
  let closed = false;

  return {
    versions: [1],
    open({ version, payload }, _contract, invocation) {
      if (closed) {
        return Promise.reject(new QuasitError(codes.closed, "TypeScript driver closed"));
      }
      if (version !== 1) {
        return Promise.reject(new QuasitError(codes.unavailable, "Unsupported TypeScript artifact"));
      }
      const source = payload.source;
      if (typeof source !== "string" || !source.trim() || Object.keys(payload).length !== 1) {
        return Promise.reject(new QuasitError(codes.invalid, "Expected a prepared TypeScript module"));
      }
      const execution = createExecution({ source, invocation, ceilings }, executions);
      executions.add(execution);
      return Promise.resolve(execution);
    },
    async close() {
      closed = true;
      await Promise.all(Array.from(executions, execution => execution.dispose()));
    },
  };
}

function createExecution(task: Omit<TaskRun, "lifetime">, executions: Set<Execution>): Execution {
  const lifetime = new AbortController();
  const run = { ...task, lifetime };
  let running: Promise<JsonObject> | undefined;
  const execution: Execution = {
    run(input) {
      if (running || lifetime.signal.aborted) {
        return Promise.reject(new QuasitError(codes.closed, "TypeScript execution closed"));
      }
      running = runTask(run, input);
      return running;
    },
    async dispose() {
      lifetime.abort();
      // run owns the outcome. Disposal only waits for the worker to exit.
      await running?.catch(() => undefined);
      executions.delete(execution);
    },
  };
  return execution;
}
