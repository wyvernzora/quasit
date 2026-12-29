import { codes, QuasitError } from "@quasit/core";

/** Refuse text that a text parameter would not carry unchanged, with the message every adapter gives. */
export function validText(...values: unknown[]) {
  if (values.some(value => typeof value !== "string" || !value.isWellFormed() || value.includes("\0"))) {
    throw new QuasitError(codes.invalid, "Namespace, key, prefix or after is not valid text");
  }
}

/** The JSON text of a value, refusing what untyped callers can pass and the types forbid, as every adapter does. */
export function serialised(value: unknown, ttlSeconds: unknown) {
  if (ttlSeconds !== undefined && !Number.isFinite(ttlSeconds)) {
    throw new QuasitError(codes.invalid, "Time to live is not a finite number");
  }
  const text = JSON.stringify(value) as string | undefined;
  if (text === undefined) {
    throw new QuasitError(codes.invalid, "Value has no JSON text");
  }
  return text;
}

/** Refuse a limit that the bigint parameter would round or overflow, with the message every adapter gives. */
export function validLimit(limit: unknown) {
  if (!Number.isSafeInteger(limit) || (limit as number) < 0) {
    throw new QuasitError(codes.invalid, "Limit is not a non-negative safe integer");
  }
}
