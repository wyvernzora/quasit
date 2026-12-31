import { codes, QuasitError } from "@quasit/core";

import type { PostgresStores } from "../../../store/open/postgres.js";
import type { Queryable } from "../../../store/queryable.js";
import { removeCheck } from "../../../store/saved/draft/check.js";
import { evidenceBytes, insertEvidence } from "../../../store/saved/validation/evidence.js";
import { replaceFeedback, reportBytes } from "../../../store/saved/validation/feedback.js";
import { memberRows } from "../../../store/saved/validation/membership.js";
import { reportIn } from "../answer.js";
import type { CheckExecution, CheckRequest } from "../queue.js";
import type { CheckReport, CheckResult } from "../result.js";
import type { CheckRules } from "../rules.js";
import type { CheckSubject } from "../subject.js";

import { abandonRun, type ClaimedRun, claimRun, finishRun, type GrantedRead, grantRead } from "./decisions.js";
import { type CheckEvidence, evidenceOf, type EvidenceCodec, type OutstandingEdge } from "./evidence.js";
import { membersOf, type PreparedRun, preparedRun } from "./subject.js";

export interface RunnerOptions {
  readonly decide: PostgresStores["decide"];
  /** Reads of the same primary that wait for no decision. */
  readonly reads: Queryable;
  readonly rules: CheckRules;
  /**
   * Have the tasks prepared that a check of this looks at, and keep what comes of them. It is done before the check is
   * claimed, since what a version was prepared to is part of the subject. It must reject unless each task that it needs
   * has a stored outcome: a subject whose `product` is null stands for a task that was refused with a diagnostic, and
   * not for one that nothing is known of.
   */
  readonly prepare: (request: CheckRequest) => Promise<void>;
  /** The checker. It must end by a limit of its own, sooner than a claim runs out. The subject is its own copy. */
  readonly check: (subject: CheckSubject) => Promise<CheckResult>;
  readonly evidence: EvidenceCodec;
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

/** Whether it can only be a word for what happened, and so no text of a host's own error. */
const isReason = (reason: unknown): reason is string => typeof reason === "string" && /^[a-z_]{1,40}$/.test(reason);

/** The report in what the checker answered. Its type is no proof of what it is, so anything else is no answer. */
function requireReport(answered: unknown, subject: CheckSubject): CheckReport {
  const { state, ...answer } = { ...(answered as object) } as Record<string, unknown>;
  const report = state === "checked" ? reportIn(answer, subject) : undefined;
  if (report) {
    return report;
  }
  const { attemptId, reason } = answer;
  if (state === "unavailable" && attemptId === subject.attemptId && isReason(reason)) {
    throw new QuasitError(codes.unavailable, `The checker gave no answer: ${reason}`);
  }
  throw new QuasitError(codes.unavailable, "The checker gave no answer to what it was asked");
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
   * The worker of the queue. Rejects as `unavailable` where the checker gave no answer, so that nothing is known and
   * nothing is stored. Whatever a decision or a read rejects with comes out as it is.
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

  /** Have the tasks prepared, and read what the check is of. Nothing if it is gone. */
  async #prepare(execution: CheckExecution, { grant }: GrantedRead) {
    const { reads, prepare } = this.#options;
    await prepare(execution);
    const rows = await memberRows(reads, execution.snapshotId);
    return rows && preparedRun(execution, rows, await membersOf(reads, grant, rows));
  }

  async #check(run: PreparedRun, claimed: Claimed): Promise<RunResult> {
    const { decide, rules, check } = this.#options;
    const report = requireReport(await check(structuredClone(run.subject)), run.subject);
    const { write, validation } = this.#finding(run, claimed, report);
    const isStored = await decide(({ db }) => finishRun(db, rules, run, write));
    return isStored ? { state: "checked", report, ...(validation && { validation }) } : { state: "stale" };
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
    const bytes = evidenceBytes(this.#options.evidence, evidence);
    return { write: session => insertEvidence(session, evidence, bytes), validation: validationOf(evidence) };
  }

  #abandon(run: PreparedRun) {
    return this.#options.decide(({ db }) => abandonRun(db, run));
  }
}
