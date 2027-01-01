import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

import type { ActivatedPair } from "./live.js";

export interface ActivationRow extends ActivatedPair {
  readonly operation: "start" | "publication" | "rollback" | "operation";
  /** In epoch milliseconds of the database's clock. */
  readonly activatedAt: number;
  /** Null for what nobody reviewed. */
  readonly message: string | null;
}

/** It begins with the one that was given, so that one which is not there is told from the oldest. */
const readRows = `SELECT id AS "activationId", cause AS operation, snapshot_id AS "snapshotId",
  settings_id AS "settingsId", activated_at AS "activatedAt", message
FROM quasit_activation
WHERE $1::text IS NULL OR seq <= (SELECT seq FROM quasit_activation WHERE id = $1)
ORDER BY seq DESC LIMIT $2`;

/** At most `limit` activations, the newest first, from before `after` if it is given. Nothing if that is not there. */
export async function earlierActivations(db: Queryable, after: string | undefined, limit: number) {
  const { rows } = await guarded(db.query(readRows, [after ?? null, after === undefined ? limit : limit + 1]));
  const found = rows as ActivationRow[];
  if (after === undefined) {
    return found;
  }
  return found.length === 0 ? undefined : found.slice(1);
}
