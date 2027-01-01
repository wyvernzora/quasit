import { codes, QuasitError } from "@quasit/core";

/** A database error can name the host, user, database, statement or values. Keep it only as the cause. */
export function failure(error: unknown, message = "Database request failed") {
  if (error instanceof QuasitError) {
    return error;
  }
  return new QuasitError(codes.unavailable, message, { cause: error });
}

/** What a query fails with when it may succeed later, by the code of the system call or Postgres's. */
const passingCodes = new Set([
  ...["ECONNREFUSED", "ECONNRESET", "ECONNABORTED", "EPIPE", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH"],
  // A server that is being restarted can have no name or socket meanwhile.
  ...["EAI_AGAIN", "ENOTFOUND", "ENOENT"],
  // A serialization failure, an unknown completion, a deadlock, a lock timeout and the two timeouts of a transaction.
  ...["40001", "40003", "40P01", "55P03", "25P03", "25P04"],
]);

/**
 * Postgres's classes for a connection that failed, for resources that ran out and for an operator's intervention. The
 * DBOS SDK tries these again too, except a cancelled query (57014), which passes here since a read can be made again.
 * PgBouncer answers 08P01 for its own failures, those that pass too.
 */
const passingClasses = ["08", "53", "57"];

/** The errors of `pg` for a connection that was lost or took too long, which have no code. */
const passingMessages = new Set([
  "Connection terminated",
  "Connection terminated unexpectedly",
  "Connection terminated due to connection timeout",
  "Client has encountered a connection error and is not queryable",
  "Query read timeout",
  "timeout exceeded when trying to connect",
  "timeout expired",
]);

/**
 * Whether a store failed only because its query lost the connection, took too long, met another transaction, found the
 * server out of a resource or was ended by an operator. Read from the error of the query itself, since the store's own
 * code and message are the same for any.
 */
export function isPassing(error: unknown) {
  const cause = error instanceof QuasitError ? error.cause : undefined;
  if (!(cause instanceof Error)) {
    return false;
  }
  const { code } = cause as { code?: unknown };
  if (typeof code !== "string") {
    return passingMessages.has(cause.message);
  }
  return passingCodes.has(code) || passingClasses.includes(code.slice(0, 2));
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
