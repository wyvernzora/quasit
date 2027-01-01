import type { RunSelectors } from "../../../durable/admission/selectors.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

/** An activation never changes, so that it is not live any more says nothing against a run that it admitted. */
const readActivation = "SELECT FROM quasit_activation WHERE id = $1 AND snapshot_id = $2 AND settings_id = $3";

/** Whether the activation that a live run was admitted by is stored, and selects what the run has. */
export async function isOfActivation(
  db: Queryable,
  { basis, settings, snapshot }: Pick<RunSelectors, "basis" | "settings" | "snapshot">,
) {
  if (basis.kind !== "live") {
    return true;
  }
  const { rows } = await guarded(db.query(readActivation, [basis.activationId, snapshot.id, settings.id]));
  return rows.length === 1;
}
