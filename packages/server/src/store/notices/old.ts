import { nowMs } from "../database-clock.js";
import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

/** The clock is read in a query of its own, so that it is read once. */
const deleteOld = `DELETE FROM quasit_failure_event WHERE (kind, subject, episode) IN (
  SELECT kind, subject, episode FROM quasit_notice
  WHERE kind <> 'run' AND decided_at < (SELECT ${nowMs} - $1::bigint) LIMIT $2::bigint)`;

/** It needs no lock, since what is decided never changes. The decision goes by its key to the failure. */
export async function deleteOldFailures(
  session: Queryable,
  { keptMs, limit }: { readonly keptMs: number; readonly limit: number },
): Promise<number> {
  return (await guarded(session.query(deleteOld, [keptMs, limit]))).rowCount ?? 0;
}
