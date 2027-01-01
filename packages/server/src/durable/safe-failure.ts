import { codes, QuasitError } from "@quasit/core";

import { type RunDamage, RunRefusal } from "../saved/read/refusal.js";

import { RecordRefusal, refusalCodes } from "./refusal.js";

/** Of a run that was found unfinished and does not go on. */
export const interruptedCode = "run_interrupted";

/** Of a run of saved tasks that is refused before it has begun. The log alone says more. */
const runRefusalCodes = {
  /** What the run was admitted with is not there, or is not what it was. */
  damaged: "run_damaged",
  /** It needs what this server cannot do, and another one may. */
  unsupported: "run_unsupported",
} as const;

const safeCodes = [
  ...Object.values(codes),
  ...Object.values(refusalCodes),
  ...Object.values(runRefusalCodes),
  interruptedCode,
] as const;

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

/** The code of a store's failure would end the run as if its task had failed, which has no line in the log. */
export const uncoded = (message: string) => (error: unknown) => {
  throw error instanceof QuasitError ? new Error(message, { cause: error }) : error;
};

/** The library gives a stored failure back as a plain error with the name and the message it had, which is its code. */
export const isSafeFailure = (error: unknown): error is Error => error instanceof Error && error.name === failureName;

/** Those that do not tell of damage. */
const damageCodes: Partial<Record<RunDamage, SafeCode>> = {
  key_missing: refusalCodes.keyMissing,
  unreadable: refusalCodes.unreadable,
  unknown_driver: runRefusalCodes.unsupported,
  unknown_abi: runRefusalCodes.unsupported,
  other_tool: runRefusalCodes.unsupported,
};

function carriedCode(error: unknown): unknown {
  if (error instanceof RunRefusal) {
    return damageCodes[error.damage] ?? runRefusalCodes.damaged;
  }
  if (error instanceof QuasitError || error instanceof RecordRefusal) {
    return error.code;
  }
  return isSafeFailure(error) ? error.message : undefined;
}

function codeOf(error: unknown): SafeCode {
  try {
    const code = carriedCode(error);
    return safeCodes.find(safe => safe === code) ?? codes.internal;
  } catch {
    // A task may throw anything, also a proxy whose every read throws.
    return codes.internal;
  }
}

/**
 * A new failure with the code of what was thrown, when that is one of this server's own failures or an error named
 * `SafeFailure` whose message is a code of the closed list, and `internal` for anything else. What went wrong, when it must be kept,
 * goes into a sealed frame.
 */
export const safeFailure = (thrown: unknown) => new SafeFailure(codeOf(thrown));
