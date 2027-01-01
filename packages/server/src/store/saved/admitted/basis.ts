import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";
import type { ActivatedPair } from "../operations/live.js";

/**
 * All activations are one line of history, in the order of their numbers, and a change of the settings keeps the
 * snapshot of the one before it. So the last publication or rollback of a snapshot up to an activation is the one that
 * made it live there.
 */
const readCheck = `SELECT published.id AS "activationId", published.validation_id AS "validationId"
FROM quasit_activation AS selected JOIN quasit_activation AS published
  ON published.snapshot_id = selected.snapshot_id AND published.seq <= selected.seq
WHERE selected.id = $1 AND selected.snapshot_id = $2 AND selected.settings_id = $3
  AND published.cause IN ('publication', 'rollback')
ORDER BY published.seq DESC LIMIT 1`;

/** The publication or the rollback that made a snapshot live, and the check of all its tasks that this was done by. */
export interface PublishedCheck {
  readonly activationId: string;
  readonly validationId: string;
}

/**
 * The publication that an activation goes back to, with its check, or nothing if none is stored that selects just this
 * snapshot and these settings, or if nothing was published before it. An activation by a change of the settings names
 * evidence of that change alone, which says nothing of the tasks. What becomes live later changes no answer, so this
 * can be asked before a decision.
 */
export async function publishedCheck(
  db: Queryable,
  { activationId, snapshotId, settingsId }: ActivatedPair,
): Promise<PublishedCheck | undefined> {
  const { rows } = await guarded(db.query(readCheck, [activationId, snapshotId, settingsId]));
  return (rows as PublishedCheck[])[0];
}
