import { codes, QuasitError } from "@quasit/core";

/** A database error can name the host, user, database, statement or values. Keep it only as the cause. */
export function failure(error: unknown, message = "Database request failed") {
  if (error instanceof QuasitError) {
    return error;
  }
  return new QuasitError(codes.unavailable, message, { cause: error });
}

/** Run one store operation, so every rejection the caller sees has a fixed message. */
export async function guarded<T>(operation: Promise<T>) {
  try {
    return await operation;
  } catch (error) {
    throw failure(error);
  }
}

/**
 * Refuse text that a text parameter would not carry unchanged: `pg` sends a lone surrogate as U+FFFD, so two IDs would
 * name one row, and Postgres refuses a NUL.
 */
export function validText(...values: string[]) {
  if (values.some(value => !value.isWellFormed() || value.includes("\0"))) {
    throw new QuasitError(codes.invalid, "ID or task name is not valid text");
  }
}
