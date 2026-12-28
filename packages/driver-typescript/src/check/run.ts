import { addAbortListener } from "node:events";
import { Worker } from "node:worker_threads";

import { codes, QuasitError } from "@quasit/core";

import type { CheckedTask, CheckTask } from "./job.js";

export interface CheckLimits {
  readonly timeoutMs: number;
  /** The worker's V8 heap for long-lived objects, in MiB. */
  readonly memoryMb: number;
}

export const checkLimits: CheckLimits = { timeoutMs: 60_000, memoryMb: 512 };

/**
 * Generate the declarations of `tasks` and type-check them in a fresh worker thread, so the work never holds up the
 * caller's event loop. The worker is terminated, and the promise rejects, when the deadline passes (`timeout`), when it
 * runs out of memory (`limit`) or when `signal` aborts (`cancelled`). Nothing it is given runs.
 */
export async function checkTasks(
  tasks: readonly CheckTask[],
  signal: AbortSignal,
  { timeoutMs, memoryMb }: CheckLimits = checkLimits,
): Promise<CheckedTask[]> {
  signal.throwIfAborted();
  const { promise, resolve, reject } = Promise.withResolvers<CheckedTask[]>();
  const worker = startWorker(tasks, memoryMb);
  const stop = (code: QuasitError["code"]) => {
    reject(new QuasitError(code, "The check stopped: " + code));
  };
  const timer = setTimeout(() => {
    stop(codes.timeout);
  }, timeoutMs);
  const listener = addAbortListener(signal, () => {
    stop(codes.cancelled);
  });
  worker.once("message", resolve);
  worker.once("error", (error: NodeJS.ErrnoException) => {
    stop(error.code === "ERR_WORKER_OUT_OF_MEMORY" ? codes.limit : codes.internal);
  });
  worker.once("exit", () => {
    stop(codes.internal);
  });
  try {
    return await promise;
  } finally {
    clearTimeout(timer);
    listener[Symbol.dispose]();
    await worker.terminate();
  }
}

function startWorker(tasks: readonly CheckTask[], memoryMb: number) {
  // A converter can print a schema's text, so the worker's output goes nowhere.
  const worker = new Worker(new URL("./worker.js", import.meta.url), {
    workerData: tasks,
    env: {},
    execArgv: [],
    stdout: true,
    stderr: true,
    resourceLimits: { maxOldGenerationSizeMb: memoryMb },
  });
  worker.stdout.resume();
  worker.stderr.resume();
  return worker;
}
