import { codes, QuasitError } from "../errors.js";

/** Driver exceptions, including their messages and causes, never enter history or the public failure. */
export function failureCode(error: unknown) {
  try {
    if (error instanceof QuasitError) {
      const code = error.code;
      if (Object.values(codes).includes(code)) {
        return code;
      }
    }
  } catch {
    // A plugin may throw an arbitrary value, including a proxy.
  }
  return codes.internal;
}

export class RunError extends QuasitError {
  constructor(
    code: QuasitError["code"],
    readonly runId: string,
    readonly historyIncomplete: boolean,
  ) {
    super(code, code === codes.cancelled ? "Invocation cancelled" : "Task invocation failed: " + code);
  }
}
