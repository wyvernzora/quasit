import { codes, QuasitError } from "@quasit/core";

import { guarded, validText } from "../failure.js";
import type { Queryable } from "../queryable.js";

import type { FailureEvent, FailureKey } from "./events.js";
import type { Suppression } from "./schema.js";

/** What is kept of each kind of failure. */
type FailureFacts =
  | {
      readonly kind: "run";
      readonly failedTaskId: string;
      readonly task: string;
      /** The automation that started the run, by its ID and its name. Both are null if none did. */
      readonly automationId: string | null;
      readonly name: string | null;
    }
  | {
      readonly kind: "source_failure";
      readonly failedTaskId: string;
      readonly task: string;
      readonly source: string;
      readonly name: string;
    }
  | { readonly kind: "target_refusal"; readonly failedTaskId: string; readonly task: string; readonly name: string }
  | { readonly kind: "connection" | "workflow"; readonly name: string };

/** A failure with what its notice says. */
export type StoredFailure = Omit<FailureEvent, "kind"> & FailureFacts;

/** What a decision is, beside its time. */
export type Disposition =
  | { readonly disposition: "admitted"; readonly activationId: string; readonly runId: string }
  | { readonly disposition: "suppressed"; readonly suppression: Suppression }
  | { readonly disposition: "dismissed"; readonly actor: string; readonly reason: string };

/** What was decided of a failure, which is never decided again. */
export type NoticeDecision = Disposition & {
  /** Epoch milliseconds of the database's clock. */
  readonly decidedAt: number;
};

export interface StoredNotice {
  readonly failure: StoredFailure;
  /** Whether what failed is a run that told of another failure. */
  readonly isNotification: boolean;
  /** Undefined while the failure is pending. */
  readonly decision: NoticeDecision | undefined;
}

const readFailure = `SELECT kind, subject, episode, reason, occurred_at AS "occurredAt",
  failed_task_id AS "failedTaskId", task, source, workflow_id AS "automationId", name,
  kind = 'run' AND EXISTS (SELECT FROM quasit_notice WHERE run_id = event.subject) AS "isNotification"
FROM quasit_failure_event AS event WHERE (kind, subject, episode) = ($1, $2, $3::bigint)`;

const columns = `disposition, decided_at AS "decidedAt", activation_id AS "activationId", run_id AS "runId",
  suppression, actor, reason`;

const readDecision = `SELECT ${columns} FROM quasit_notice WHERE (kind, subject, episode) = ($1, $2, $3::bigint)`;

const insertDecision = `INSERT INTO quasit_notice
  (kind, subject, episode, disposition, decided_at, activation_id, run_id, suppression, actor, reason)
VALUES ($1, $2, $3, $4, floor(extract(epoch FROM clock_timestamp()) * 1000), $5, $6, $7, $8, $9)
RETURNING ${columns}`;

/** A check of the table sees to it that exactly the members of its disposition are there. */
const decisionOf = (row: object) =>
  Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)) as unknown as NoticeDecision;

const keyOf = ({ kind, subject, episode }: FailureKey) => [kind, subject, episode];

/**
 * A failure and what was decided of it, or nothing if there is no such failure. That it is still pending is certain only
 * under the lock of the workspace.
 */
export async function readNotice(db: Queryable, key: FailureKey): Promise<StoredNotice | undefined> {
  validText(key.subject);
  const [failure] = (await guarded(db.query(readFailure, keyOf(key)))).rows as Record<string, unknown>[];
  if (!failure) {
    return undefined;
  }
  const { isNotification, ...stored } = failure;
  const [decided] = (await guarded(db.query(readDecision, keyOf(key)))).rows as object[];
  return {
    failure: stored as unknown as StoredFailure,
    isNotification: isNotification === true,
    decision: decided && decisionOf(decided),
  };
}

/** Store what is decided of a pending failure. `session` holds the lock of the workspace since before it was read. */
export async function storeDecision(
  session: Queryable,
  key: FailureKey,
  decided: Disposition,
): Promise<NoticeDecision> {
  const { disposition, activationId, runId, suppression, actor, reason } = { ...none, ...decided };
  const values = [...keyOf(key), disposition, activationId, runId, suppression, actor, reason];
  const [stored] = (await guarded(session.query(insertDecision, values))).rows as object[];
  if (!stored) {
    throw new QuasitError(codes.internal, "A decision was not stored");
  }
  return decisionOf(stored);
}

const none = { activationId: null, runId: null, suppression: null, actor: null, reason: null };
