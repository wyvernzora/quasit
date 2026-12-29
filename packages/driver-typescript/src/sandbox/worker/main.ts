import { once } from "node:events";
import { readFileSync } from "node:fs";
import { parentPort, workerData, type MessagePort } from "node:worker_threads";

import { EvalFlags, Intrinsics, QuickJS, type JSValueHandle } from "quickjs-wasi";

import { readMessage, type Job, type Report } from "../messages.js";

import { bridge } from "./bridge.js";
import { callFailures, type CallFailures } from "./call-failures.js";
import { bootstrap } from "./bootstrap.js";

interface Guest {
  readonly vm: QuickJS;
  readonly port: MessagePort;
  readonly run: JSValueHandle;
  readonly failures: CallFailures;
}

type Settled = Awaited<ReturnType<QuickJS["resolvePromise"]>>;

/** What `promiseState` is until the promise settles. */
const pendingState = 0;

async function execute(port: MessagePort, job: Job): Promise<Report> {
  const failures = callFailures();
  using vm = await createVm(job, failures);
  // Release the failure objects before the VM.
  using failed = failures;
  const channel = bridge(vm, port, failed, job);
  using call = channel.call;
  using run = bootstrap(vm, job, call);
  // The first parent message acknowledges that guest accounting is armed.
  port.postMessage("ready" satisfies Report);
  await once(port, "message");
  port.on("message", channel.deliver);
  return await runModule({ vm, port, run, failures: failed }, job.source);
}

function createVm(job: Job, failures: CallFailures) {
  return QuickJS.create({
    wasm: readFileSync(new URL(import.meta.resolve("quickjs-wasi/quickjs.wasm"))),
    memoryLimit: job.memoryBytes,
    timezoneOffset: 0,
    intrinsics: Intrinsics.ALL & ~(Intrinsics.PERFORMANCE | Intrinsics.WEAK_REF),
    wasi: frozenClock(job.startedAt),
    onUnhandledRejection: failures.track,
  });
}

// QuickJS reads time only through this import, for `Date` and its PRNG seed. Every clock answers the instant the
// host started the invocation, so the guest gets dates but no moving clock of its own.
function frozenClock(startedAt: number) {
  return (memory: { buffer: ArrayBuffer }) => ({
    fd_write: () => 8,
    clock_time_get(_clock: number, _precision: bigint, result: number) {
      new DataView(memory.buffer).setBigUint64(result, BigInt(startedAt) * 1_000_000n, true);
      return 0;
    },
  });
}

async function runModule({ vm, port, run, failures }: Guest, source: string): Promise<Report> {
  using module = vm.evalCode(source, "task.mjs", EvalFlags.TYPE_MODULE);
  vm.executePendingJobs();
  const exports = await vm.resolvePromise(module);
  if ("error" in exports) {
    return { failure: "execution" };
  }
  using main = exports.value.getProp("default");
  using result = vm.callFunction(run, vm.undefined, main);
  const settled = vm.resolvePromise(result);
  vm.executePendingJobs();
  const report = () => {
    // Once its promise has settled, the task is returning and waits for nothing.
    if (result.promiseState === pendingState) {
      port.postMessage("drained" satisfies Report);
    }
  };
  report();
  // Listeners run in the order they were added, so a reply is delivered and its jobs have run before this one.
  port.on("message", report);
  try {
    return outcomeReport(await settled, failures);
  } finally {
    port.off("message", report);
  }
}

function outcomeReport(output: Settled, failures: CallFailures): Report {
  // Only a failure object the bridge created names a call. Any other rejection is the task's own.
  const culprit = "error" in output ? failures.callOf(output.error) : failures.firstUnobserved();
  if (culprit !== undefined) {
    return { failed: culprit };
  }
  if ("error" in output) {
    return { failure: "execution" };
  }
  const message = readMessage(output.value);
  return "failure" in message ? message : { result: message.text };
}

if (parentPort) {
  const port = parentPort;
  const report = await execute(port, workerData as Job).catch(() => ({ failure: "execution" }) as const);
  port.postMessage(report);
}
