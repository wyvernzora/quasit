import { codes, QuasitError, type CellRuntime, type Execution, type JsonObject } from "@quasit/core";

import type { SandboxOptions } from "./contract.js";
import { runCell } from "./run-cell.js";

/** Version 1 carries prepared ESM. Only the catalog needs a compiler. */
export function createTypeScriptRuntime(limits: SandboxOptions["limits"] = {}): CellRuntime {
  const ceilings = { ...limits };
  const executions = new Set<Execution>();
  let closed = false;

  return {
    versions: [1],
    open({ version, payload }, _contract, invocation) {
      if (closed) return Promise.reject(new QuasitError(codes.closed, "TypeScript runtime closed"));
      if (version !== 1) return Promise.reject(new QuasitError(codes.unavailable, "Unsupported TypeScript artifact"));
      const source = payload.source;
      if (typeof source !== "string" || !source.trim() || Object.keys(payload).length !== 1)
        return Promise.reject(new QuasitError(codes.invalid, "Expected a prepared TypeScript module"));

      const lifetime = new AbortController();
      let task: Promise<JsonObject> | undefined;
      const execution: Execution = {
        run(input) {
          if (task || lifetime.signal.aborted)
            return Promise.reject(new QuasitError(codes.closed, "TypeScript execution closed"));
          task = runCell(source, input, invocation, ceilings, lifetime);
          return task;
        },
        async dispose() {
          lifetime.abort();
          // run owns the outcome. Disposal only waits for the worker to exit.
          await task?.catch(() => undefined);
          executions.delete(execution);
        },
      };
      executions.add(execution);
      return Promise.resolve(execution);
    },
    async close() {
      closed = true;
      await Promise.all(Array.from(executions, execution => execution.dispose()));
    },
  };
}
