import type { MessagePort } from "node:worker_threads";

import type { Deferred, QuickJS } from "quickjs-wasi";

import { maxToolBytes, maxCalls, readMessage, type Reply, type Report } from "./messages.js";

export function bridge(vm: QuickJS, port: MessagePort) {
  const pending = new Map<number, Deferred>();
  let next = 0;
  let failed = false;
  let remaining = maxToolBytes;

  function deliver({ id, output }: Reply) {
    const promise = pending.get(id);
    if (!promise) return;
    pending.delete(id);
    try {
      if (output === undefined) {
        using reason = vm.newError("Tool failed");
        promise.reject(reason);
      } else {
        using value = vm.newString(output);
        promise.resolve(value);
      }
      promise.handle.dispose();
      vm.executePendingJobs();
    } catch {
      port.postMessage({ failure: "execution" } satisfies Report);
    }
  }

  const call = vm.newFunction("call", (slot, data) => {
    if (failed) return vm.undefined;
    const id = next++;
    const message = readMessage(data);
    if ("failure" in message || id >= maxCalls || message.bytes > remaining) {
      failed = true;
      port.postMessage("failure" in message ? message : ({ failure: "limit" } satisfies Report));
      return vm.undefined;
    }
    remaining -= message.bytes;
    const promise = vm.newPromise();
    pending.set(id, promise);
    port.postMessage({ id, slot: slot.toNumber(), input: message.text } satisfies Report);
    return promise.handle;
  });
  return { call, deliver };
}
