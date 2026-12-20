import { addAbortListener } from "node:events";
import { Worker } from "node:worker_threads";

import type { Json } from "@quasit/core";

import type { SandboxOptions } from "./contract.js";
import { dispatch } from "./dispatch.js";
import { SandboxError } from "./error.js";
import { maxToolBytes, type Report } from "./messages.js";
import { prepare } from "./prepare.js";

/** One fresh worker and WASM instance. Always wait for exit before returning. */
export async function runSandbox(options: SandboxOptions): Promise<Json> {
  const started = performance.now();
  const { signal } = options;
  if (signal?.aborted) throw new SandboxError("cancelled");
  const { job, tools, cpuMs, timeoutMs } = prepare(options);
  const worker = new Worker(new URL("./worker.js", import.meta.url), {
    workerData: job,
    env: {},
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 64 },
  });
  const controller = new AbortController();
  const { promise, resolve, reject } = Promise.withResolvers<Json>();
  let remaining = maxToolBytes;

  function fail(code: SandboxError["code"]) {
    reject(new SandboxError(code));
    controller.abort();
  }

  // Active worker time includes synchronous WASM and microtask drains, but
  // excludes time idle awaiting a host reply. Check again at each crossing.
  function active() {
    if (controller.signal.aborted) return false;
    if (signal?.aborted) fail("cancelled");
    else if (performance.now() - started >= timeoutMs) fail("timeout");
    else if (worker.performance.eventLoopUtilization().active >= cpuMs) fail("cpu");
    return !controller.signal.aborted;
  }

  const timer = setInterval(active, Math.min(10, cpuMs, timeoutMs));
  const listener =
    signal &&
    addAbortListener(signal, () => {
      fail("cancelled");
    });
  worker.once("error", () => {
    fail("execution");
  });
  worker.once("exit", () => {
    if (!controller.signal.aborted) fail("execution");
  });
  worker.on("message", (report: Report) => {
    if (!active()) return;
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
    void dispatch(report, tools, controller.signal).then(
      reply => {
        if (!active()) return;
        remaining -= Buffer.byteLength(reply.output ?? "");
        if (remaining < 0) {
          fail("bridge");
          return;
        }
        worker.postMessage(reply);
      },
      () => {
        fail("bridge");
      },
    );
  });
  try {
    return await promise;
  } finally {
    clearInterval(timer);
    listener?.[Symbol.dispose]();
    await worker.terminate();
  }
}
