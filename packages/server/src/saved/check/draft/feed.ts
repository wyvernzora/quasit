import type { PostgresStores } from "../../../store/open/postgres.js";
import type { Queryable } from "../../../store/queryable.js";
import { type PendingCheck, pendingCheck, requestCheck } from "../../../store/saved/draft/check.js";
import { lockHeads } from "../../../store/saved/draft/heads.js";
import { contextIdOf } from "../context.js";
import type { SavedCheckQueue } from "../queue.js";
import type { CheckRules } from "../rules.js";

/** How long to wait after each failure in a row, and after every one that follows. */
const retryDelaysMs = [1_000, 5_000, 30_000] as const;
const longestDelayMs = 300_000;

export interface DraftFeedOptions {
  readonly decide: PostgresStores["decide"];
  /** Reads of the same primary that wait for no decision. */
  readonly reads: Queryable;
  readonly rules: CheckRules;
  readonly queue: Pick<SavedCheckQueue<unknown>, "request" | "withdrawSave">;
  /** Hears of what kept a check from being made. It must not throw. */
  readonly onFailure: (cause: unknown) => void;
}

/**
 * The check that the draft waits for, to be made in the context of now. If a save asked for it in another one, what was
 * found in that says nothing, so the check then is of every task.
 */
async function presentCheck(session: Queryable, rules: CheckRules): Promise<PendingCheck | undefined> {
  await lockHeads(session);
  const pending = await pendingCheck(session);
  if (!pending) {
    return undefined;
  }
  const contextId = contextIdOf(await rules.contextOf(session, pending.scope));
  return contextId === pending.contextId ? pending : requestCheck(session, { ...pending, contextId });
}

/**
 * Has the queue check the draft for as long as the database says that it waits for that. Only the row of the pending
 * check says so, and only a check that finished removes it, so nothing is lost with this process.
 */
export class DraftFeed {
  readonly #options: DraftFeedOptions;
  #wakes = 0;
  #failures = 0;
  #retry: NodeJS.Timeout | undefined;
  #isClosed = false;

  constructor(options: DraftFeedOptions) {
    this.#options = options;
  }

  /**
   * Look for a pending check now: after each save, and once at the start. Never rejects, since the save is saved
   * whatever becomes of its check. Resolves when the check has ended, which nobody has to wait for.
   */
  async wake(): Promise<void> {
    if (this.#isClosed) {
      return;
    }
    this.#wakes += 1;
    try {
      await this.#check();
    } catch (error) {
      this.#options.onFailure(error);
      this.#retryLater();
    }
  }

  /** Start no other check, not even one that waits its turn. One that runs goes on. */
  close() {
    this.#isClosed = true;
    this.#options.queue.withdrawSave();
    this.#rest();
  }

  async #check() {
    const { decide, reads, rules, queue, onFailure } = this.#options;
    let wakes = this.#wakes;
    const request = await decide(({ db }) => presentCheck(db, rules));
    if (!request) {
      this.#restSince(wakes);
      return;
    }
    if (this.#isClosed) {
      return;
    }
    const outcome = await queue.request(request, new AbortController().signal);
    if (outcome.status === "superseded") {
      // Whoever asked for the newer one sees to it.
      return;
    }
    if (outcome.status === "unavailable") {
      onFailure(outcome.cause);
    }
    wakes = this.#wakes;
    if (await pendingCheck(reads)) {
      this.#retryLater();
    } else {
      this.#restSince(wakes);
    }
  }

  /** Rest if nothing was left after so many wakes. A later one can be of a save that came after that was read. */
  #restSince(wakes: number) {
    if (this.#wakes === wakes) {
      this.#rest();
    }
  }

  /** Nothing is left to try again, and the next failure is the first one in a row. */
  #rest() {
    this.#failures = 0;
    clearTimeout(this.#retry);
    this.#retry = undefined;
  }

  #retryLater() {
    if (this.#isClosed || this.#retry) {
      return;
    }
    const delay = retryDelaysMs[this.#failures] ?? longestDelayMs;
    this.#failures += 1;
    this.#retry = setTimeout(() => {
      this.#retry = undefined;
      void this.wake();
    }, delay).unref();
  }
}
