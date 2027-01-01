import type { Digest } from "../../../saved/identity/ids.js";
import { guarded, validText } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

export interface AskedTests {
  readonly snapshotId: string;
  readonly caseIds: readonly string[];
  /** Of what a test may really do. One that may do anything else is left out. */
  readonly permissions: Digest;
}

/** The selectors of a row are only read if it is newer than all that were tests with these permissions. */
const readNewest = `SELECT newest.id FROM quasit_snapshot_case AS member
CROSS JOIN LATERAL (
  SELECT admitted.run_id AS id FROM quasit_run_admission AS admitted
  JOIN quasit_snapshot_case AS tested
    ON tested.snapshot_id = admitted.snapshot_id AND tested.case_id = admitted.case_id
  WHERE admitted.case_id = member.case_id AND tested.version_id = member.version_id
    AND convert_from(admitted.selectors, 'UTF8')::json #>> '{basis,permissions}' = $3
  ORDER BY admitted.admitted_at DESC, admitted.run_id COLLATE "C" DESC LIMIT 1
) AS newest
WHERE member.snapshot_id = $1 AND member.case_id = ANY($2)`;

/**
 * The ID of the last test that was admitted of each of these cases, in the version that the snapshot has. It may have
 * been of another snapshot. A case without one is left out.
 */
export async function newestTests(db: Queryable, { snapshotId, caseIds, permissions }: AskedTests): Promise<string[]> {
  validText(snapshotId, ...caseIds);
  const { rows } = await guarded(db.query(readNewest, [snapshotId, caseIds, permissions]));
  return (rows as { readonly id: string }[]).map(({ id }) => id);
}
