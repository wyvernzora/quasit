import type { Queryable } from "../../store/queryable.js";
import { MissingRecords } from "../../store/saved/draft/contents.js";
import type { TaskPreparer } from "../prepare/worker/preparer.js";

import { type CheckContext, contextIdOf } from "./context.js";
import { CheckGrant } from "./grant.js";
import type { CheckJob } from "./job.js";
import { type ContractSource, knownContracts } from "./read/contracts.js";
import { type SelectionLimits, selectionLimits } from "./read/limits.js";
import { CheckRefusal } from "./read/refusal.js";
import { selectedRecords } from "./read/selection.js";
import type { CheckFailure, CheckResult } from "./result.js";
import type { CheckSubject } from "./subject.js";

export interface CheckerOptions {
  /** Reads of the primary that wait for no decision. */
  readonly reads: Queryable;
  readonly contracts: ContractSource;
  /** `check` of the one `TaskPreparer` of the server. */
  readonly check: TaskPreparer["check"];
  readonly limits?: Partial<SelectionLimits>;
}

/**
 * Checks saved selections: what the tasks of a snapshot make of each other, and what a case makes of its task. It reads
 * and hands over what a process then checks. It prepares nothing, stores nothing and runs nothing.
 */
export class SavedChecker {
  readonly #options: CheckerOptions;
  readonly #limits: SelectionLimits;

  constructor(options: CheckerOptions) {
    this.#options = options;
    this.#limits = { ...selectionLimits, ...options.limits };
  }

  /**
   * Check the subject of `grant` in the context that it names. A failure of the host is told as `unavailable`, and
   * nothing of it is to be kept as a verdict. What the database rejects with comes out as it is, and so does a fault
   * in the server's own code, such as a call without a grant.
   */
  async check(grant: CheckGrant, context: CheckContext): Promise<CheckResult> {
    const subject = CheckGrant.subjectOf(grant);
    try {
      return await this.#options.check(await this.#jobOf(subject, context));
    } catch (error) {
      const reason = refusalOf(error);
      if (reason === undefined) {
        throw error;
      }
      return { state: "unavailable", attemptId: subject.attemptId, reason };
    }
  }

  async #jobOf(subject: CheckSubject, context: CheckContext): Promise<CheckJob> {
    if (contextIdOf(context) !== subject.contextId) {
      throw new CheckRefusal("context_changed");
    }
    const { reads, contracts } = this.#options;
    const { links, ...records } = await selectedRecords(reads, subject, this.#limits);
    return { subject, ...records, ...(await knownContracts(contracts, context, links, this.#limits)) };
  }
}

function refusalOf(error: unknown): CheckFailure | undefined {
  if (error instanceof CheckRefusal) {
    return error.reason;
  }
  return error instanceof MissingRecords ? "damaged_record" : undefined;
}
