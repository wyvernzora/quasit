import { addAbortListener } from "node:events";
import { Worker } from "node:worker_threads";

import type { Json } from "@quasit/core";

import { executionBudget } from "./budget.js";
import type { SandboxOptions } from "./options.js";
import { SandboxError } from "./error.js";
import type { Job } from "./messages.js";
import { sandboxOutcome, type SandboxOutcome } from "./outcome.js";
import { prepare } from "./prepare.js";
import { listen } from "./reports.js";

/** One fresh worker and WASM instance. Always wait for exit before returning. */
export async function runSandbox(options: SandboxOptions): Promise<Json> {
  const started = performance.now();
  const { signal, drained } = options;
  if (signal !== undefined && !(signal instanceof AbortSignal)) {
    throw new SandboxError("invalid");
  }
  if (signal?.aborted) {
    throw new SandboxError("cancelled");
  }
  const { job, tools, cpuMs, timeoutMs } = prepare(options);
  const outcome = sandboxOutcome();

  // Registration can throw. Acquire the listener first and release it even
  // if worker construction fails.
  await using resources = new AsyncDisposableStack();
  if (signal) {
    resources.use(
      addAbortListener(signal, () => {
        outcome.fail("cancelled");
      }),
    );
  }
  const worker = startWorker(job);
  resources.defer(async () => {
    await worker.terminate();
  });

  const budget = executionBudget(started + timeoutMs, cpuMs, () => worker.performance.eventLoopUtilization().active);
  const running = () => stillRunning(outcome, budget, signal);
  resources.use(setInterval(running, Math.min(10, cpuMs, timeoutMs)));
  listen({ worker, outcome, budget, tools, drained, running, failures: new Map(), replyBytesLeft: job.maxToolBytes });
  return await outcome.promise;
}

function startWorker(job: Job) {
  return new Worker(new URL("./worker/main.js", import.meta.url), {
    workerData: job,
    env: {},
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 64 },
  });
}

function stillRunning(
  outcome: SandboxOutcome,
  budget: ReturnType<typeof executionBudget>,
  signal: AbortSignal | undefined,
) {
  if (outcome.stopped.aborted) {
    return false;
  }
  const reason = signal?.aborted ? "cancelled" : budget.exceeded(performance.now());
  if (reason) {
    outcome.fail(reason);
  }
  return !outcome.stopped.aborted;
}
