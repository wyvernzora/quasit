import type { MessagePort } from "node:worker_threads";

import type { Deferred, QuickJS } from "quickjs-wasi";

import type { callFailures } from "./call-failures.js";
import { maxToolBytes, readMessage, type Reply, type Report } from "./messages.js";

// The cap is checked here, at the source, so a guest that floods calls cannot fill the parent's queue.
export function bridge(vm: QuickJS, port: MessagePort, failures: ReturnType<typeof callFailures>, maxCalls: number) {
  const pending = new Map<number, Deferred>();
  let next = 0;
  let failed = false;
  let remaining = maxToolBytes;

  function deliver({ id, output, code = "tool" }: Reply) {
    const promise = pending.get(id);
    if (!promise) return;
    pending.delete(id);
    try {
      if (output === undefined) {
        promise.reject(failures.create(vm, id, code));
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
