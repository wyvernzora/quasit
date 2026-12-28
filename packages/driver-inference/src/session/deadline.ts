import { addAbortListener } from "node:events";

import { codes, QuasitError } from "@quasit/core";

export type Deadline = ReturnType<typeof startDeadline>;

export function startDeadline(controller: AbortController, timeoutMs: number, parent: AbortSignal | undefined) {
  const { signal } = controller;
  const started = performance.now();
  const expire = () => {
    controller.abort(new QuasitError(codes.timeout, "Prompt deadline exceeded"));
  };
  const cancel = () => {
    controller.abort(new QuasitError(codes.cancelled, "Prompt cancelled"));
  };
  const listenerFailed = () => {
    controller.abort(new QuasitError(codes.internal, "Progress listener failed"));
  };
  const listener = parent && addAbortListener(parent, cancel);
  const timer = setTimeout(expire, timeoutMs);

  function check() {
    if (parent?.aborted) {
      cancel();
    }
    if (performance.now() - started >= timeoutMs) {
      expire();
    }
    signal.throwIfAborted();
  }

  function stop() {
    clearTimeout(timer);
    listener?.[Symbol.dispose]();
  }

  return { started, check, listenerFailed, stop };
}
