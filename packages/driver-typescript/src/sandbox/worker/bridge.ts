import type { MessagePort } from "node:worker_threads";

import type { Deferred, JSValueHandle, QuickJS } from "quickjs-wasi";

import { readMessage, type Job, type Reply, type Report } from "../messages.js";

import type { CallFailures } from "./call-failures.js";

type Caps = Pick<Job, "maxCalls" | "maxToolBytes">;

interface Link {
  readonly vm: QuickJS;
  readonly port: MessagePort;
  readonly pending: Map<number, Deferred>;
}

export function bridge(vm: QuickJS, port: MessagePort, failures: CallFailures, caps: Caps) {
  const link: Link = { vm, port, pending: new Map() };
  const call = vm.newFunction("call", guestCall(link, caps));
  const deliver = (reply: Reply) => {
    deliverReply(link, failures, reply);
  };
  return { call, deliver };
}

function deliverReply({ vm, port, pending }: Link, failures: CallFailures, { id, output, code = "tool" }: Reply) {
  const promise = pending.get(id);
  if (!promise) {
    return;
  }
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

// The caps are checked here, at the source, so a guest that floods calls cannot fill the parent's queue.
function guestCall({ vm, port, pending }: Link, caps: Caps) {
  let nextId = 0;
  let stopped = false;
  let bytesLeft = caps.maxToolBytes;
  return (slot: JSValueHandle, data: JSValueHandle) => {
    if (stopped) {
      return vm.undefined;
    }
    const id = nextId++;
    const message = readMessage(data);
    if ("failure" in message || id >= caps.maxCalls || message.bytes > bytesLeft) {
      stopped = true;
      port.postMessage("failure" in message ? message : ({ failure: "limit" } satisfies Report));
      return vm.undefined;
    }
    bytesLeft -= message.bytes;
    const promise = vm.newPromise();
    pending.set(id, promise);
    port.postMessage({ id, slot: slot.toNumber(), input: message.text } satisfies Report);
    return promise.handle;
  };
}
