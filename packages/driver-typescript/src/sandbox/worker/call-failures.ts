import type { JSValueHandle, QuickJS } from "quickjs-wasi";

interface CreatedFailure {
  readonly id: number;
  readonly handle: JSValueHandle;
}

interface UnhandledRejection {
  readonly id: number;
  readonly promise: JSValueHandle;
}

interface FailureRecords {
  readonly created: Map<number, CreatedFailure>;
  /** Rejected promises nobody has handled yet, whose reason is a failure object. */
  readonly unhandled: Map<number, UnhandledRejection>;
}

interface Rejection {
  readonly promise: JSValueHandle;
  readonly reason: JSValueHandle;
  readonly handled: boolean;
}

/**
 * The failure objects handed to the guest, recognized by object identity alone. Each stays alive until disposal, so
 * no other value can share its identity, and a copy, a forgery or a rewritten `code` never counts as a failed call.
 */
export function callFailures() {
  const created = new Map<number, CreatedFailure>();
  const unhandled = new Map<number, UnhandledRejection>();

  return {
    create(vm: QuickJS, id: number, code: string) {
      const handle = vm.newError("Tool failed");
      using text = vm.newString(code);
      vm.defineProp(handle, "code", text);
      created.set(handle.identity, { id, handle });
      return handle;
    },
    callOf(value: JSValueHandle) {
      return created.get(value.identity)?.id;
    },
    /** QuickJS reports a rejection without a handler, and again once a handler is attached. */
    track: (promise: JSValueHandle, reason: JSValueHandle, handled: boolean) => {
      trackRejection({ created, unhandled }, { promise, reason, handled });
    },
    /** The call that failed first among those whose rejection is still unhandled. */
    firstUnobserved() {
      const ids = new Set(Array.from(unhandled.values(), ({ id }) => id));
      return Array.from(created.values()).find(({ id }) => ids.has(id))?.id;
    },
    [Symbol.dispose]() {
      disposeAll(unhandled.values(), ({ promise }) => promise);
      disposeAll(created.values(), ({ handle }) => handle);
    },
  };
}

export type CallFailures = ReturnType<typeof callFailures>;

function trackRejection({ created, unhandled }: FailureRecords, rejection: Rejection) {
  const key = rejection.promise.identity;
  if (rejection.handled) {
    unhandled.get(key)?.promise.dispose();
    unhandled.delete(key);
    return;
  }
  const failure = created.get(rejection.reason.identity);
  if (failure && !unhandled.has(key)) {
    unhandled.set(key, { id: failure.id, promise: rejection.promise.dup() });
  }
}

function disposeAll<T>(entries: Iterable<T>, handleOf: (entry: T) => JSValueHandle) {
  for (const entry of entries) {
    handleOf(entry).dispose();
  }
}
