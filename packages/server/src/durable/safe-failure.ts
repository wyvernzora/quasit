import { codes, QuasitError } from "@quasit/core";

import { RecordRefusal, refusalCodes } from "./refusal.js";

const safeCodes = [...Object.values(codes), ...Object.values(refusalCodes)] as const;

export type SafeCode = (typeof safeCodes)[number];

const failureName = "SafeFailure";

/**
 * The only thing a workflow or a step may throw towards the durable execution library, which stores the name, message,
 * stack, cause and own members of whatever is thrown, and logs some of them. It has a code and nothing else.
 */
export class SafeFailure extends Error {
  override name = failureName;

  constructor(readonly code: SafeCode) {
    super(code);
    delete this.stack;
  }
}

/** The library gives a stored failure back as a plain error with the name and the code it had. */
const carriesCode = (error: unknown): error is { readonly code: unknown } =>
  error instanceof QuasitError ||
  error instanceof RecordRefusal ||
  (error instanceof Error && error.name === failureName);

function codeOf(error: unknown): SafeCode {
  try {
    const code = carriesCode(error) ? error.code : undefined;
    return safeCodes.find(safe => safe === code) ?? codes.internal;
  } catch {
    // A task may throw anything, also a proxy whose every read throws.
    return codes.internal;
  }
}

/**
 * A new failure with the code of what was thrown, when that is one of this server's own failures or an error named
 * `SafeFailure` with a code of the closed list, and `internal` for anything else. What went wrong, when it must be kept,
 * goes into a sealed frame.
 */
export const safeFailure = (thrown: unknown) => new SafeFailure(codeOf(thrown));
