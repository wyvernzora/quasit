import type { PostgresStores } from "../../../store/open/postgres.js";
import { cancelled, type CheckOutcome, type SavedCheckQueue, untilAborted } from "../queue.js";
import type { CheckFailure } from "../result.js";
import type { CheckRules } from "../rules.js";
import { CheckUnavailable } from "../run/failure.js";
import type { RunResult } from "../run/runner.js";

import { type CheckSelection, holdSelection, releaseSelection, type SelectionRefusal } from "./decisions.js";

/** The most requests that may be open, among them those whose caller has gone before their check ended. */
const maxOpen = 64;

export interface SelectionChecksOptions {
  readonly decide: PostgresStores["decide"];
  readonly rules: CheckRules;
  readonly queue: Pick<SavedCheckQueue<RunResult>, "request">;
}

export type SelectionResult =
  | RunResult
  /** Nothing is known of the selection, for a reason if the check has one. Whoever asks again gets another check. */
  | { readonly state: "unavailable"; readonly reason?: CheckFailure }
  | SelectionRefusal;

function resultOf(outcome: CheckOutcome<RunResult>): SelectionResult {
  switch (outcome.status) {
    case "finished":
      // Others may have waited for the same one.
      return structuredClone(outcome.result);
    case "unavailable": {
      const { cause } = outcome;
      return { state: "unavailable", ...(cause instanceof CheckUnavailable && { reason: cause.reason }) };
    }
    default:
      return { state: "busy" };
  }
}

/**
 * Tests and reviews of what someone selected. Requests for the same share one check, but each has a pin of its own, and
 * each is allowed its result only by what is so when it gets it.
 */
export class SelectionChecks {
  readonly #options: SelectionChecksOptions;
  #open = 0;

  constructor(options: SelectionChecksOptions) {
    this.#options = options;
  }

  /**
   * When `signal` aborts, only this wait rejects, as `cancelled`. The check goes on, and the selection is held until it
   * has ended. Nothing is begun for one that has aborted already.
   */
  async check(selection: CheckSelection, signal: AbortSignal): Promise<SelectionResult> {
    if (signal.aborted) {
      throw cancelled();
    }
    // The caller can go on to change what it passed.
    const checking = this.#check(structuredClone(selection));
    // Nobody else hears of a failure once the caller has gone.
    checking.catch(() => undefined);
    return await untilAborted(checking, signal);
  }

  async #check(selection: CheckSelection): Promise<SelectionResult> {
    if (this.#open >= maxOpen) {
      return { state: "busy" };
    }
    this.#open += 1;
    try {
      return await this.#checkHeld(selection);
    } finally {
      this.#open -= 1;
    }
  }

  async #checkHeld(selection: CheckSelection): Promise<SelectionResult> {
    const { decide, rules, queue } = this.#options;
    const held = await decide(({ db }) => holdSelection(db, rules, selection));
    if (held.state !== "held") {
      return held;
    }
    const outcome = await queue.request(held.request, new AbortController().signal);
    const refusal = await decide(({ db }) => releaseSelection(db, rules, held));
    return refusal ?? resultOf(outcome);
  }
}
