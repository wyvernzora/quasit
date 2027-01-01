import { encodeBasis } from "../../../src/saved/review/form.js";
import type { ReviewSelection } from "../../../src/saved/review/stored.js";
import type { Queryable } from "../../../src/store/queryable.js";

const expiresAt = 4_102_444_800_000;

/**
 * Write a finished review of what the validation is of, as an activation by hand needs one. It has the ID that the
 * activation is to have. It protects nothing and asks for nothing.
 */
export async function insertReview(
  db: Queryable,
  id: string,
  validationId: string,
  operation: ReviewSelection["operation"] = "publication",
) {
  const sql = "SELECT snapshot_id, settings_id FROM quasit_validation WHERE id = $1";
  const [row] = (await db.query(sql, [validationId])).rows as { snapshot_id: string; settings_id: string }[];
  const isRollback = operation === "rollback";
  const selection: ReviewSelection = {
    ...{ id, operation, actor: "someone", installationId: "installation", restoreEpoch: "0", liveId: "live" },
    ...{ targetId: isRollback ? "target" : null, draftSeq: isRollback ? null : 0n, contextId: "x1", caseIds: [] },
    ...{ snapshotId: row?.snapshot_id ?? "", settingsId: row?.settings_id ?? "" },
  };
  const basis = { protected: isRollback ? null : [], cases: [], required: [], blocked: [] };
  const { installationId, restoreEpoch, liveId, targetId, snapshotId, settingsId, contextId, draftSeq } = selection;
  await db.query(
    `INSERT INTO quasit_review (id, operation, actor, installation_id, restore_epoch, live_activation,
      target_activation, snapshot_id, settings_id, context_id, draft_seq, case_ids, expires_at, validation_id, basis)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, '{}', $12, $13, $14)`,
    [
      ...[id, operation, selection.actor, installationId, restoreEpoch, liveId, targetId, snapshotId, settingsId],
      ...[contextId, draftSeq, expiresAt, validationId, encodeBasis({ ...selection, validationId, expiresAt }, basis)],
    ],
  );
}
