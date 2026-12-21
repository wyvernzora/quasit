import { addAbortListener } from "node:events";
import { Worker } from "node:worker_threads";

import type { Json } from "@quasit/core";

import { executionBudget } from "./budget.js";
import type { SandboxOptions } from "./contract.js";
import { dispatch } from "./dispatch.js";
import { SandboxError } from "./error.js";
import { maxToolBytes, type Report } from "./messages.js";
import { prepare } from "./prepare.js";

/** One fresh worker and WASM instance. Always wait for exit before returning. */
export async function runSandbox(options: SandboxOptions): Promise<Json> {
  const started = performance.now();
  const { signal } = options;
  if (signal !== undefined && !(signal instanceof AbortSignal)) throw new SandboxError("invalid");
  if (signal?.aborted) throw new SandboxError("cancelled");
  const { job, tools, cpuMs, timeoutMs } = prepare(options);
  const controller = new AbortController();
  const { promise, resolve, reject } = Promise.withResolvers<Json>();
  let remaining = maxToolBytes;
  const failures = new Map<number, unknown>();

  function fail(code: SandboxError["code"]) {
    reject(new SandboxError(code));
    controller.abort();
  }

  // Registration can throw. Acquire the listener first and release it even
  // if worker construction fails.
  await using resources = new AsyncDisposableStack();
  if (signal) {
    resources.use(
      addAbortListener(signal, () => {
        fail("cancelled");
      }),
    );
  }
  const worker = new Worker(new URL("./worker.js", import.meta.url), {
    workerData: job,
    env: {},
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 64 },
  });

  resources.defer(async () => {
    await worker.terminate();
  });

  const budget = executionBudget(started + timeoutMs, cpuMs, () => worker.performance.eventLoopUtilization().active);
  function active() {
    if (controller.signal.aborted) return false;
    const reason = signal?.aborted ? "cancelled" : budget.exceeded(performance.now());
    if (reason) fail(reason);
    return !controller.signal.aborted;
  }

  resources.use(setInterval(active, Math.min(10, cpuMs, timeoutMs)));
  worker.once("error", () => {
    fail("execution");
  });
  worker.once("exit", () => {
    if (!controller.signal.aborted) fail("execution");
  });
  worker.on("message", (report: Report) => {
    if (!active()) return;
    if (report === "ready") {
      budget.startGuest();
      worker.postMessage("start");
      return;
    }
    if ("failed" in report) {
      // A call failure the task let escape fails it with that call's own error. The first settlement wins.
      if (failures.has(report.failed)) reject(failures.get(report.failed));
      fail("bridge");
      return;
    }
    if ("failure" in report) {
      fail(report.failure);
      return;
    }
    if ("result" in report) {
      try {
        resolve(JSON.parse(report.result) as Json);
        controller.abort();
      } catch {
        fail("bridge");
      }
      return;
    }
    void dispatch(report, tools, controller.signal, failures).then(
      reply => {
        if (!active()) return;
        remaining -= Buffer.byteLength(reply.output ?? "");
        if (remaining < 0) {
          fail("limit");
          return;
        }
        worker.postMessage(reply);
      },
      (error: unknown) => {
        fail(error instanceof SandboxError && error.code === "limit" ? "limit" : "bridge");
      },
    );
  });
  return await promise;
}
