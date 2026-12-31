import type { ExplicitScope } from "../../../saved/check/queue.js";
import { guarded, validText } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

const readScope = `SELECT ($2::text IS NULL OR EXISTS (
    SELECT FROM quasit_snapshot_task WHERE snapshot_id = saved.id AND task_id = $2
  )) AND ($3::text IS NULL OR EXISTS (
    SELECT FROM quasit_snapshot_case WHERE snapshot_id = saved.id AND case_id = $3 AND task_id = $2
  )) AS "isInside"
FROM quasit_snapshot AS saved WHERE id = $1`;

/** Whether the snapshot has the task to test, and the case as one of that task. Nothing if there is no snapshot. */
export async function holdsScope(db: Queryable, snapshotId: string, scope: ExplicitScope) {
  const { root = null, caseId = null } = scope.kind === "test" ? scope : {};
  validText(snapshotId, root ?? "", caseId ?? "");
  const { rows } = await guarded(db.query(readScope, [snapshotId, root, caseId]));
  return (rows as { readonly isInside: boolean }[])[0]?.isInside;
}
