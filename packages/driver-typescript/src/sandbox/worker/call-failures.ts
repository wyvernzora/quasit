import type { JSValueHandle, QuickJS } from "quickjs-wasi";

/**
 * The failure objects handed to the guest, recognized by object identity alone. Each stays alive until disposal, so
 * no other value can share its identity, and a copy, a forgery or a rewritten `code` never counts as a failed call.
 */
export function callFailures() {
  const created = new Map<number, { id: number; handle: JSValueHandle }>();
  // Rejected promises nobody has handled yet, whose reason is a failure object.
  const unobserved = new Map<number, { id: number; promise: JSValueHandle }>();

  return {
    create(vm: QuickJS, id: number, code: string) {
      const handle = vm.newError("Tool failed");
      using text = vm.newString(code);
      vm.defineProp(handle, "code", text);
      created.set(handle.identity, { id, handle });
      return handle;
    },
    /** The call this value is the failure of, if it is one. */
    callOf(value: JSValueHandle) {
      return created.get(value.identity)?.id;
    },
    /** QuickJS reports a rejection without a handler, and again once a handler is attached. */
    track: (promise: JSValueHandle, reason: JSValueHandle, handled: boolean) => {
      const key = promise.identity;
      if (handled) {
        unobserved.get(key)?.promise.dispose();
        unobserved.delete(key);
        return;
      }
      const failure = created.get(reason.identity);
      if (failure && !unobserved.has(key)) unobserved.set(key, { id: failure.id, promise: promise.dup() });
    },
    /** The call that failed first among those whose rejection is still unhandled. */
    firstUnobserved() {
      const ids = new Set(Array.from(unobserved.values(), ({ id }) => id));
      for (const { id } of created.values()) if (ids.has(id)) return id;
    },
    [Symbol.dispose]() {
      for (const { promise } of unobserved.values()) promise.dispose();
      for (const { handle } of created.values()) handle.dispose();
    },
  };
}
