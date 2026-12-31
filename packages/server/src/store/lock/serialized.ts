import { AsyncLocalStorage } from "node:async_hooks";

import type { Client } from "pg";

import { codes, QuasitError } from "@quasit/core";

import { oneAtATime } from "../../server/one-at-a-time.js";
import type { Queryable } from "../queryable.js";

import { Decision, type DecisionScope, leavesSessionUnfit } from "./decision.js";
import type { Ownership } from "./ownership.js";

export const lostLock = (cause?: unknown) =>
  new QuasitError(codes.unavailable, "Lost the database lock", cause === undefined ? {} : { cause });

/**
 * The lock session behind one queue, once it is initialized. A statement sent beside the queue would join whichever
 * transaction is open, and be rolled back with it.
 */
export class SerializedSession {
  /** Each query waits for its turn. Used only by an operation that was admitted. */
  readonly db: Queryable = { query: (text, values) => this.#inTurn(() => this.#query(text, values)) };
  readonly #client: Client;
  readonly #ownership: Ownership;
  readonly #decisionTimeoutMs: number;
  readonly #queue = oneAtATime();
  readonly #admitted = new Set<Promise<unknown>>();
  readonly #deciding = new AsyncLocalStorage<{ ended: boolean }>();
  #closing = false;

  constructor(client: Client, ownership: Ownership, decisionTimeoutMs: number) {
    this.#client = client;
    this.#ownership = ownership;
    this.#decisionTimeoutMs = decisionTimeoutMs;
  }

  /** Start `operation`, which a drain waits for, unless the session is closing or the caller is itself in a decision. */
  async admit<Result>(operation: () => Promise<Result>): Promise<Result> {
    if (this.#closing) {
      throw new QuasitError(codes.unavailable, "The database is closing");
    }
    // It would wait for the decision, which may be waiting for it.
    if (this.#deciding.getStore()?.ended === false) {
      throw new QuasitError(codes.invalid, "A decision cannot wait for the lock session, which it holds");
    }
    const running = operation();
    this.#admitted.add(running);
    try {
      return await running;
    } finally {
      this.#admitted.delete(running);
    }
  }

  /** Do `work` in one transaction, which has the session to itself. */
  decide<Result>(work: (scope: DecisionScope) => Promise<Result>): Promise<Result> {
    return this.admit(() =>
      this.#inTurn(() => {
        const decision = new Decision(this.#client, this.#ownership, this.#decisionTimeoutMs);
        const deciding = { ended: false };
        return this.#deciding
          .run(deciding, () => decision.perform(work))
          .finally(() => {
            deciding.ended = true;
          });
      }),
    );
  }

  /** Admit nothing more, and wait for what was admitted. */
  async drain() {
    this.#closing = true;
    await Promise.allSettled(this.#admitted);
  }

  #inTurn<Result>(work: () => Promise<Result>) {
    return this.#queue.run(async () => {
      if (this.#ownership.dropped()) {
        throw lostLock();
      }
      return work();
    });
  }

  async #query(text: string, values?: unknown[]) {
    try {
      return await this.#client.query(text, values);
    } catch (error) {
      if (leavesSessionUnfit(error)) {
        this.#ownership.drop();
      }
      throw error;
    }
  }
}
