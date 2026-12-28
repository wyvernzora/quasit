import type { Json } from "@quasit/core";

import { SandboxError } from "./error.js";

export interface SandboxOutcome {
  readonly promise: Promise<Json>;
  readonly stopped: AbortSignal;
  succeed(value: Json): void;
  fail(code: SandboxError["code"]): void;
  /** Settles with a tool's own error, leaving the run to be stopped by a failure after it. */
  rejectWith(error: unknown): void;
}

/** How one sandbox run settles. Settling stops the run; the first settlement wins. */
export function sandboxOutcome(): SandboxOutcome {
  const controller = new AbortController();
  const { promise, resolve, reject } = Promise.withResolvers<Json>();
  return {
    promise,
    stopped: controller.signal,
    succeed(value: Json) {
      resolve(value);
      controller.abort();
    },
    fail(code: SandboxError["code"]) {
      reject(new SandboxError(code));
      controller.abort();
    },
    rejectWith(error: unknown) {
      reject(error);
    },
  };
}
