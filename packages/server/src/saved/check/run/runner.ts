import { setTimeout as sleep } from "node:timers/promises";

import type { PostgresStores } from "../../../store/open/postgres.js";
import type { Queryable } from "../../../store/queryable.js";
import { removeCheck } from "../../../store/saved/draft/check.js";
import { evidenceBytes, insertEvidence } from "../../../store/saved/validation/evidence.js";
import { replaceFeedback, reportBytes } from "../../../store/saved/validation/feedback.js";
import { memberRows } from "../../../store/saved/validation/membership.js";
import { resultIn } from "../answer.js";
import type { SavedChecker } from "../checker.js";
import type { PreparationCoordinator } from "../../prepare/attempt/coordinator.js";
import type { CheckExecution } from "../queue.js";
import { CheckRefusal } from "../read/refusal.js";
import type { CheckReport, CheckResult } from "../result.js";
import type { CheckRules } from "../rules.js";
import { requiredTasks } from "../scope.js";
import type { CheckSubject } from "../subject.js";

import {
  abandonRun,
  type ClaimedRun,
  claimRun,
  finishRun,
  type GrantedRead,
  grantRead,
  longestCheckMs,
} from "./decisions.js";
import { type CheckEvidence, evidenceOf, type OutstandingEdge } from "./evidence.js";
import { CheckUnavailable } from "./failure.js";
import { prepareTasks } from "./preparation.js";
import { memberContents, membersOf, type PreparedRun, preparedRun } from "./subject.js";

export interface RunnerOptions {
  readonly decide: PostgresStores["decide"];
  /** Reads of the same primary that wait for no decision. */
  readonly reads: Queryable;
  readonly rules: CheckRules;
  /** Prepares the tasks that a check looks at, before it is claimed, since their products are part of its subject. */
  readonly preparation: Pick<PreparationCoordinator, "prepare">;
  readonly checker: Pick<SavedChecker, "check">;
  /** After it a check counts as one that timed out. For a test, shorter than usual. */
  readonly checkTimeoutMs?: number;
}

/** The stored evidence of a test or a review with nothing wrong. */
export interface Validation {
  readonly validationId: string;
  /** In epoch milliseconds of the database's clock. Whoever goes by it asks again under the lock. */
  readonly expiresAt: number;
  /** What it assumes, and someone still has to accept. */
  readonly outstanding: readonly OutstandingEdge[];
}

export type RunResult =
  | { readonly state: "checked"; readonly report: CheckReport; readonly validation?: Validation }
  | Exclude<ClaimedRun, { readonly state: "claimed" }>;

type Claimed = Extract<ClaimedRun, { readonly state: "claimed" }>;

interface Finding {
  readonly write: (session: Queryable) => Promise<void>;
  readonly validation?: Validation;
}

const validationOf = ({ subject, expiresAt, outstanding }: CheckEvidence): Validation => ({
  validationId: subject.attemptId,
  expiresAt,
  outstanding,
});

/**
 * An own copy of the report in what the checker answered. Its type is no proof of what it is: `resultIn` holds it to
 * every task that the scope reaches by the subject, which this server read itself.
 */
function requireReport(answered: unknown, subject: CheckSubject): CheckReport {
  const result = structuredClone(resultIn(answered, subject));
  if (result?.state === "checked") {
    return result.report;
  }
  throw new CheckUnavailable("The checker gave no answer", result?.reason ?? "malformed_answer");
}

/** A selection that is too large to be read is told as such, and everything else as it is. */
function rejectUnread(cause: unknown): never {
  throw cause instanceof CheckRefusal ? new CheckUnavailable("The selection was not read", cause.reason) : cause;
}

/**
 * Makes one check from its claim to its end. Only while the claim holds, and nothing that the check was made from has
 * changed, is anything stored of it. No transaction is open while tasks are prepared or checked.
 */
export class CheckRunner {
  readonly #options: RunnerOptions;

  constructor(options: RunnerOptions) {
    this.#options = options;
  }

  /**
   * The worker of the queue. Rejects as `unavailable` where the selection is too large, its tasks were not prepared or
   * the checker gave no answer, so that nothing is known and nothing is stored. Whatever else a decision or a read
   * rejects with comes out as it is.
   */
  async run(execution: CheckExecution): Promise<RunResult> {
    const { decide, rules } = this.#options;
    const granted = await decide(({ db }) => grantRead(db, rules, execution));
    const run = granted && (await this.#prepare(execution, granted));
    if (!run) {
      return { state: "stale" };
    }
    const claimed = await decide(({ db }) => claimRun(db, rules, run));
    if (claimed.state !== "claimed") {
      return claimed;
    }
    try {
      return await this.#check(run, claimed);
    } catch (error) {
      // Why the check failed is what is worth reading. A claim that stays runs out.
      await this.#abandon(run).catch(() => undefined);
      throw error;
    }
  }

  /**
   * Nothing if the snapshot is gone. Until the check is claimed, nothing holds that of a save which another one
   * replaced, so it can go at any time, and then no failure to read or to prepare its members says anything.
   */
  async #prepare(execution: CheckExecution, granted: GrantedRead) {
    try {
      return await this.#prepareMembers(execution, granted);
    } catch (error) {
      const rows = await memberRows(this.#options.reads, execution.snapshotId).catch(() => granted.rows);
      if (rows) {
        throw error;
      }
      return undefined;
    }
  }

  /** Have the tasks prepared that the scope reaches, and read what the check is of. Nothing if it is gone. */
  async #prepareMembers(execution: CheckExecution, { grant, rows }: GrantedRead) {
    const { reads, preparation } = this.#options;
    const { snapshotId, scope } = execution;
    const contents = await memberContents(reads, grant, rows).catch(rejectUnread);
    const tasks = requiredTasks({ scope, ...membersOf(rows, contents) });
    const isThere = await prepareTasks(preparation, { snapshotId, tasks });
    const prepared = isThere && (await memberRows(reads, snapshotId));
    return prepared ? preparedRun(execution, prepared, contents) : undefined;
  }

  async #check(run: PreparedRun, claimed: Claimed): Promise<RunResult> {
    const { decide, rules } = this.#options;
    const report = requireReport(await this.#answer(claimed), run.subject);
    const { write, validation } = this.#finding(run, claimed, report);
    const isStored = await decide(({ db }) => finishRun(db, rules, run, write));
    return isStored ? { state: "checked", report, ...(validation && { validation }) } : { state: "stale" };
  }

  /** What the checker says, or that it took too long. It gets copies, and may go on with them after that. */
  async #answer({ grant, context }: Claimed): Promise<CheckResult> {
    const { checker, checkTimeoutMs = longestCheckMs } = this.#options;
    const { attemptId } = grant.subject;
    const isOver = new AbortController();
    const timeout = sleep(checkTimeoutMs, { state: "unavailable", attemptId, reason: "timeout" } as const, {
      signal: isOver.signal,
      ref: false,
    });
    try {
      return await Promise.race([checker.check(grant, structuredClone(context)), timeout]);
    } finally {
      isOver.abort();
    }
  }

  /** What to store of a report, with everything encoded that a decision would otherwise wait for. */
  #finding({ subject, subjectDigest }: PreparedRun, { context, claimedAt }: Claimed, report: CheckReport): Finding {
    const { scope } = subject;
    if (scope.kind === "save") {
      const bytes = reportBytes(report);
      return {
        write: async session => {
          await replaceFeedback(session, { ...subject, scope }, bytes);
          await removeCheck(session);
        },
      };
    }
    const evidence = evidenceOf({ subject, subjectDigest, context, checkedAt: claimedAt }, report);
    if (!evidence) {
      return { write: () => Promise.resolve() };
    }
    const bytes = evidenceBytes(evidence);
    return { write: session => insertEvidence(session, evidence, bytes), validation: validationOf(evidence) };
  }

  #abandon(run: PreparedRun) {
    return this.#options.decide(({ db }) => abandonRun(db, run));
  }
}
