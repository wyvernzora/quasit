import { once } from "node:events";
import { readFileSync } from "node:fs";
import { parentPort, workerData, type MessagePort } from "node:worker_threads";

import { EvalFlags, Intrinsics, QuickJS } from "quickjs-wasi";

import { bridge } from "./bridge.js";
import { callFailures } from "./call-failures.js";
import { bootstrap } from "./guest.js";
import { readMessage, type Job, type Report } from "./messages.js";

async function execute(port: MessagePort, job: Job): Promise<Report> {
  const failures = callFailures();
  using vm = await QuickJS.create({
    wasm: readFileSync(new URL(import.meta.resolve("quickjs-wasi/quickjs.wasm"))),
    memoryLimit: job.memoryBytes,
    timezoneOffset: 0,
    intrinsics: Intrinsics.ALL & ~(Intrinsics.PERFORMANCE | Intrinsics.WEAK_REF),
    // QuickJS reads time only through this import, for `Date` and its PRNG seed. Every clock answers the instant the
    // host started the invocation, so the guest gets dates but no moving clock of its own.
    wasi: (memory: { buffer: ArrayBuffer }) => ({
      fd_write: () => 8,
      clock_time_get(_clock: number, _precision: bigint, result: number) {
        new DataView(memory.buffer).setBigUint64(result, BigInt(job.now) * 1_000_000n, true);
        return 0;
      },
    }),
    onUnhandledRejection: failures.track,
  });
  // Release the failure objects before the VM.
  using failed = failures;
  const channel = bridge(vm, port, failed, job.maxCalls);
  using call = channel.call;
  using run = bootstrap(vm, job, call);
  // The first parent message acknowledges that guest accounting is armed.
  port.postMessage("ready" satisfies Report);
  await once(port, "message");
  port.on("message", channel.deliver);
  using module = vm.evalCode(job.source, "task.mjs", EvalFlags.TYPE_MODULE);
  vm.executePendingJobs();
  const exports = await vm.resolvePromise(module);
  if ("error" in exports) return { failure: "execution" };
  using main = exports.value.getProp("default");
  using result = vm.callFunction(run, vm.undefined, main);
  const settled = vm.resolvePromise(result);
  vm.executePendingJobs();
  const output = await settled;
  // Only a failure object the bridge created names a call. Any other rejection is the task's own.
  const culprit = "error" in output ? failed.callOf(output.error) : failed.firstUnobserved();
  if (culprit !== undefined) return { failed: culprit };
  if ("error" in output) return { failure: "execution" };
  const message = readMessage(output.value);
  return "failure" in message ? message : { result: message.text };
}

if (parentPort) {
  const port = parentPort;
  const report = await execute(port, workerData as Job).catch(() => ({ failure: "execution" }) as const);
  port.postMessage(report);
}
