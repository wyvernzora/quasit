import type { Queryable } from "../queryable.js";

import { failureEventTables } from "./events.js";

/** Why nobody is told of a failure. An event is suppressed once and for all. */
export const suppressions = [
  /** The settings name no failure task. */
  "disabled",
  /** What failed is the failure task itself. */
  "failure_task",
  /** What failed is a run that told of another failure. */
  "notification",
] as const;

export type Suppression = (typeof suppressions)[number];

/**
 * What was decided of an event, once. An event without a row is pending. An admitted one has the activation whose
 * failure task was started and the ID of that run, which stays when the run is gone.
 *
 * A row goes only with its event. Were it deleted alone, the event would be pending again and told of twice, so whoever
 * lets go of old failures deletes the events. The key to an activation has no index, since none is ever deleted.
 */
const noticeTable = `
CREATE TABLE IF NOT EXISTS quasit_notice (
  kind text NOT NULL,
  subject text NOT NULL,
  episode bigint NOT NULL,
  disposition text NOT NULL CHECK (disposition IN ('admitted', 'suppressed', 'dismissed')),
  decided_at double precision NOT NULL,
  activation_id text REFERENCES quasit_activation,
  run_id text UNIQUE,
  suppression text CHECK (suppression IN (${suppressions.map(reason => `'${reason}'`).join(", ")})),
  actor text CHECK (actor <> ''),
  reason text CHECK (reason <> ''),
  PRIMARY KEY (kind, subject, episode),
  FOREIGN KEY (kind, subject, episode) REFERENCES quasit_failure_event ON DELETE CASCADE,
  CONSTRAINT quasit_notice_has_disposition CHECK (CASE disposition
    WHEN 'admitted' THEN num_nulls(activation_id, run_id) = 0 AND num_nonnulls(suppression, actor, reason) = 0
    WHEN 'suppressed' THEN suppression IS NOT NULL AND num_nonnulls(activation_id, run_id, actor, reason) = 0
    ELSE num_nulls(actor, reason) = 0 AND num_nonnulls(activation_id, run_id, suppression) = 0
  END)
);
`;

/** After the schema of the saved tables. One simple query, as that one. */
export async function applyNoticeSchema(db: Queryable) {
  await db.query(failureEventTables + noticeTable);
}
