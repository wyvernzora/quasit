import { AsyncLocalStorage } from "node:async_hooks";

import type { Client } from "pg";

import { codes, QuasitError } from "@quasit/core";

import { oneAtATime } from "../../server/one-at-a-time.js";
import type { Queryable } from "../queryable.js";

import type { Ownership } from "./ownership.js";

/** The commit was not confirmed, so all of the transaction may have been committed, or nothing. */
export class UnknownCommitError extends Error {
  override name = "UnknownCommitError";

  constructor(cause: unknown) {
    super("It is not known whether the transaction was committed", { cause });
  }
}

/** What the work of a decision may use until it settles. Operations that overlap are done one after another. */
export interface DecisionScope {
  readonly db: Queryable;
  /** One operation of a library that asks for the session itself, on which it neither begins nor ends a transaction. */
  readonly onSession: <Result>(operation: (session: Client) => Promise<Result>) => Promise<Result>;
}

/**
 * What Postgres ends a session with: an operator's or its own shutdown, and the limits of an idle or long transaction.
 * By code, since the severity is in the language of the server.
 */
const endsSession = /^(57P|25P0[34]$)/;

/**
 * Whether nothing more may be sent on the session. Either the driver stopped waiting, so the statement may still be
 * running, or the server ended the session, which the driver announces only later. It announces a connection that broke
 * before its statements fail.
 */
export function leavesSessionUnfit(error: unknown) {
  if (!(error instanceof Error)) {
    return false;
  }
  const { code } = error as { code?: unknown };
  return error.message === "Query read timeout" || (typeof code === "string" && endsSession.test(code));
}

/** How long the driver waits for a statement, from the options or the URL. Its types leave the parameters out. */
function answerTimeoutMs(session: Client) {
  const { connectionParameters } = session as Client & { connectionParameters: { query_timeout: number | string } };
  return Number(connectionParameters.query_timeout);
}

/** The decision that the caller is an operation of. */
const operatingIn = new AsyncLocalStorage<Decision>();

/**
 * One transaction on the lock session, which nothing else may use from its begin to its confirmed end. Work that does
 * not end is rolled back at its limit. If an operation it started does not end either, the session is given up, since
 * nothing can list every way in which an operation comes to wait for its own decision.
 */
export class Decision {
  readonly #session: Client;
  readonly #ownership: Ownership;
  readonly #timeoutMs: number;
  readonly #operations = oneAtATime();
  readonly #failed = Promise.withResolvers<undefined>();
  #sealed = false;
  #failure: { readonly error: unknown } | undefined;

  constructor(session: Client, ownership: Ownership, timeoutMs: number) {
    this.#session = session;
    this.#ownership = ownership;
    this.#timeoutMs = timeoutMs;
  }

  async perform<Result>(work: (scope: DecisionScope) => Promise<Result>): Promise<Result> {
    await this.#send("BEGIN", ["BEGIN"]);
    let result: Result;
    try {
      result = await this.#finish(work);
    } catch (error) {
      await this.#rollBack();
      throw error;
    }
    await this.#commit();
    return result;
  }

  /** Do the work and all it has started. Rejects if any of it failed, also when the work went on regardless. */
  async #finish<Result>(work: (scope: DecisionScope) => Promise<Result>) {
    const expired = Promise.withResolvers<never>();
    // Nothing else hears of it when the work throws before it gives a promise.
    expired.promise.catch(() => undefined);
    const timer = setTimeout(() => {
      expired.reject(this.#fail(new QuasitError(codes.timeout, "The decision took too long")));
    }, this.#timeoutMs);
    let result: Result;
    try {
      result = await Promise.race([work(this.#scope()), expired.promise]);
    } finally {
      this.#sealed = true;
      // What was started would otherwise be sent after the end of the transaction, on its own.
      await this.#drain();
      clearTimeout(timer);
    }
    if (this.#failure) {
      throw this.#failure.error;
    }
    return result;
  }

  /**
   * Wait for what was started, but once an operation has failed or the limit has passed only for as long as one
   * statement may take: what had not begun by then fails at once. A throw of the work alone does not start that time.
   */
  async #drain() {
    const drained = this.#operations.drain().then(() => true);
    await Promise.race([drained, this.#failed.promise]);
    const late = Promise.withResolvers<false>();
    const timer = setTimeout(late.resolve, answerTimeoutMs(this.#session), false);
    if (!(await Promise.race([drained, late.promise]))) {
      this.#ownership.drop();
    }
    clearTimeout(timer);
  }

  /** Keep the first failure, and give it back. */
  #fail(error: unknown) {
    this.#failure ??= { error };
    this.#failed.resolve(undefined);
    return this.#failure.error;
  }

  #scope(): DecisionScope {
    return {
      db: { query: (text, values) => this.#operate(session => session.query(text, values)) },
      onSession: operation => this.#operate(operation),
    };
  }

  #operate<Result>(operation: (session: Client) => Promise<Result>) {
    const refusal = this.#refusal();
    const operating = refusal
      ? Promise.reject<Result>(refusal)
      : this.#operations.run(() => operatingIn.run(this, () => this.#unlessFailed(operation)));
    // Whoever started it may never wait for it, and the rejection would then end the process.
    operating.catch(() => undefined);
    return operating;
  }

  #refusal() {
    if (operatingIn.getStore() === this) {
      const error = new QuasitError(
        codes.invalid,
        "An operation of a decision cannot wait for another operation of it",
      );
      this.#fail(error);
      return error;
    }
    return this.#sealed ? new QuasitError(codes.closed, "The decision has ended") : undefined;
  }

  async #unlessFailed<Result>(operation: (session: Client) => Promise<Result>) {
    if (this.#failure) {
      throw this.#failure.error;
    }
    try {
      return await operation(this.#session);
    } catch (error) {
      this.#fail(error);
      if (leavesSessionUnfit(error)) {
        this.#ownership.drop();
      }
      throw error;
    }
  }

  async #rollBack() {
    // Why the transaction is rolled back is what is worth reading.
    await this.#send("ROLLBACK", ["ROLLBACK"]).catch(() => undefined);
  }

  async #commit() {
    const answer = await this.#send("COMMIT", ["COMMIT", "ROLLBACK"]).catch((error: unknown) => {
      throw new UnknownCommitError(error);
    });
    // Postgres answers so, without an error, when a statement had failed that nothing here heard of.
    if (answer === "ROLLBACK") {
      throw new Error("The transaction was rolled back, since a statement in it had failed");
    }
  }

  /** Begin or end the transaction. Unless that is confirmed, a later commit could include what this one wrote. */
  async #send(statement: string, answers: readonly string[]) {
    try {
      const { command } = await this.#session.query(statement);
      if (!answers.includes(command)) {
        throw new Error(`The database answered ${statement} with ${command}`);
      }
      return command;
    } catch (error) {
      this.#ownership.drop();
      throw error;
    }
  }
}
