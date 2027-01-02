import { guarded, validText } from "../failure.js";
import type { Queryable } from "../queryable.js";

import type { FailureEvent, FailureKey } from "./events.js";

/** A failure that nothing is decided about, with what a log says of it. */
export interface PendingFailure extends FailureKey, Pick<FailureEvent, "occurredAt" | "reason"> {
  /** The name of the task that failed. An automation or a connection that is broken has none. */
  readonly task: string | null;
  /** The ID of the automation that started the run that failed. */
  readonly automationId: string | null;
}

export interface PendingFailures {
  readonly limit: number;
  /** The last failure of the page before, whatever was decided of it. */
  readonly after?: FailureKey & Pick<FailureEvent, "occurredAt">;
}

// Only a source that fails has a `source`, and `task` is then its target.
const readPending = `SELECT kind, subject, episode, occurred_at AS "occurredAt", reason,
  coalesce(source, task) AS task, workflow_id AS "automationId"
FROM quasit_failure_event AS event
WHERE (occurred_at, kind COLLATE "C", subject COLLATE "C", episode) > ($1::double precision, $2::text, $3::text, $4::bigint)
  AND NOT EXISTS (
    SELECT FROM quasit_notice AS notice
    WHERE (notice.kind, notice.subject, notice.episode) = (event.kind, event.subject, event.episode)
  )
ORDER BY occurred_at, kind COLLATE "C", subject COLLATE "C", episode LIMIT $5::bigint`;

const beforeTheFirst = { occurredAt: -Infinity, kind: "", subject: "", episode: "0" };

/**
 * The pending failures after a place, by their time and then by the bytes of their key. Whoever looks for all of them
 * goes on from the last of each page, so that one that stays pending holds up none after it, and starts again from the
 * first after a page that is not full: a failure can be committed after one with a later time.
 */
export async function pendingFailures(db: Queryable, { limit, after }: PendingFailures): Promise<PendingFailure[]> {
  const { occurredAt, kind, subject, episode } = after ?? beforeTheFirst;
  validText(subject);
  const { rows } = await guarded(db.query(readPending, [occurredAt, kind, subject, episode, limit]));
  return rows as PendingFailure[];
}
