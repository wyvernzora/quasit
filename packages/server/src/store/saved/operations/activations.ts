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

/** A publication or a rollback that changed one task. */
export interface TaskChangeRow extends Pick<ActivationRow, "activationId" | "snapshotId" | "activatedAt"> {
  readonly operation: "publication" | "rollback";
  /** Its number among all activations, as Postgres writes it. */
  readonly activationSeq: string;
  readonly message: string;
  /** Null, as the name is, where it took the task away. */
  readonly versionId: string | null;
  readonly name: string | null;
}

/**
 * What an activation has of the task is compared with what the one before it has, whatever that was made by. Such a
 * change of the settings has the snapshot that was live already, so nothing is missed by leaving it out.
 */
const readChanges = `SELECT made.id AS "activationId", made.seq AS "activationSeq", made.cause AS operation,
  made.activated_at AS "activatedAt", made.message, made.snapshot_id AS "snapshotId",
  present.version_id AS "versionId", present.name
FROM quasit_activation AS made
LEFT JOIN quasit_activation AS earlier ON earlier.seq = made.predecessor
LEFT JOIN quasit_snapshot_task AS present ON present.snapshot_id = made.snapshot_id AND present.task_id = $3
LEFT JOIN quasit_snapshot_task AS past ON past.snapshot_id = earlier.snapshot_id AND past.task_id = $3
WHERE ($1::text IS NULL OR made.seq <= (SELECT seq FROM quasit_activation WHERE id = $1))
  AND (made.id = $1
    OR made.cause IN ('publication', 'rollback') AND present.version_id IS DISTINCT FROM past.version_id)
ORDER BY made.seq DESC LIMIT $2`;

interface Page {
  /** What the one before it ended with, if it is not the first. */
  readonly after: string | undefined;
  readonly limit: number;
}

async function pageOf<Row>(db: Queryable, sql: string, { after, limit }: Page, ...more: readonly string[]) {
  const { rows } = await guarded(db.query(sql, [after ?? null, after === undefined ? limit : limit + 1, ...more]));
  const found = rows as Row[];
  if (after === undefined) {
    return found;
  }
  return found.length === 0 ? undefined : found.slice(1);
}

/** At most `limit` activations, the newest first, from before `after` if it is given. Nothing if that is not there. */
export const earlierActivations = (db: Queryable, page: Page) => pageOf<ActivationRow>(db, readRows, page);

/** As `earlierActivations`, those that changed the task of this ID alone. None for an ID that no task ever had. */
export const taskChanges = (db: Queryable, taskId: string, page: Page) =>
  pageOf<TaskChangeRow>(db, readChanges, page, taskId);
