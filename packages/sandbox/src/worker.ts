import { once } from "node:events";
import { readFileSync } from "node:fs";
import { parentPort, workerData, type MessagePort } from "node:worker_threads";

import { EvalFlags, Intrinsics, QuickJS } from "quickjs-wasi";

import { bridge } from "./bridge.js";
import { bootstrap } from "./guest.js";
import { readMessage, type Job, type Report } from "./messages.js";

async function execute(port: MessagePort, job: Job): Promise<Report> {
  using vm = await QuickJS.create({
    wasm: readFileSync(new URL(import.meta.resolve("quickjs-wasi/quickjs.wasm"))),
    memoryLimit: job.memoryBytes,
    timezoneOffset: 0,
    intrinsics: Intrinsics.ALL & ~(Intrinsics.DATE | Intrinsics.PERFORMANCE | Intrinsics.WEAK_REF),
    wasi: () => ({ fd_write: () => 8 }),
  });
  const channel = bridge(vm, port);
  using call = channel.call;
  using run = bootstrap(vm, job, call);
  // The first parent message acknowledges that guest accounting is armed.
  port.postMessage("ready" satisfies Report);
  await once(port, "message");
  port.on("message", channel.deliver);
  using module = vm.evalCode(job.source, "cell.mjs", EvalFlags.TYPE_MODULE);
  vm.executePendingJobs();
  const exports = await vm.resolvePromise(module);
  if ("error" in exports) return { failure: "execution" };
  using main = exports.value.getProp("default");
  using result = vm.callFunction(run, vm.undefined, main);
  const settled = vm.resolvePromise(result);
  vm.executePendingJobs();
  const output = await settled;
  if ("error" in output) return { failure: "execution" };
  const resultText = readMessage(output.value);
  return resultText === undefined ? { failure: "bridge" } : { result: resultText };
}

if (parentPort) {
  const port = parentPort;
  const report = await execute(port, workerData as Job).catch(() => ({ failure: "execution" }) as const);
  port.postMessage(report);
}
