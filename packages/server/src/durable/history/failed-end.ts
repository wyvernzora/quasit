import { guarded, isPassing } from "../../store/failure.js";
import type { Queryable } from "../../store/queryable.js";
import { openStep } from "../interruption/scan.js";
import { rootPath } from "../interruption/tree.js";
import { ceilingsFor, maxRunBytes } from "../journal/ceilings.js";
import { decodedOperation } from "../journal/saved-steps.js";
import type { KeyRing } from "../key-ring.js";
import type { StoredOperation } from "../library.js";
import type { SafeCode } from "../safe-failure.js";

/** The last step that the run has saved, if it is the close of its root. Any other is not read, which can be large. */
const readClose = `SELECT workflow_uuid, function_id, function_name, output, error, serialization, child_workflow_id,
  application_name
FROM dbos.operation_outputs
WHERE workflow_uuid = $1 AND function_name LIKE '%:${rootPath}:close:%'
  AND function_id = (SELECT max(function_id) FROM dbos.operation_outputs WHERE workflow_uuid = $1)`;

/**
 * The code that a failed run ended with, from the sealed end of its root. Undefined if that is not saved or cannot be
 * read. Rejects only for a database that may answer later.
 */
export async function failedEndCode(db: Queryable, keys: KeyRing, runId: string): Promise<SafeCode | undefined> {
  try {
    const [row] = (await guarded(db.query(readClose, [runId]))).rows as StoredOperation[];
    const saved = row && (await decodedOperation(runId, row));
    if (!saved || "failure" in saved) {
      return undefined;
    }
    // Not the run's own limit, which only its sealed argument has.
    const { body } = await openStep(saved, { keys, lineage: runId, maxBytes: ceilingsFor(maxRunBytes).frame });
    return "error" in body ? body.error : undefined;
  } catch (error) {
    if (isPassing(error)) {
      throw error;
    }
    return undefined;
  }
}
