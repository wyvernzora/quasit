import type { RunSelectors } from "../../../durable/admission/selectors.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

/** An activation never changes, so that it is not live any more says nothing against a run that it admitted. */
const readDiffering = `SELECT CASE
  WHEN NOT EXISTS (SELECT FROM quasit_settings_version WHERE id = $1 AND digest = $2) THEN 'settings'
  WHEN $3 AND NOT EXISTS (
    SELECT FROM quasit_activation WHERE id = $4 AND snapshot_id = $5 AND settings_id = $1
  ) THEN 'basis'
END AS differing`;

/**
 * Which of the settings and the activation that a run was admitted by is not stored, or nothing if both are. The
 * settings are held to the digest beside them and not to their bytes, since nothing defines yet how it is made.
 */
export async function differingBasis(
  db: Queryable,
  { basis, settings, snapshot }: Pick<RunSelectors, "basis" | "settings" | "snapshot">,
) {
  const activation = basis.kind === "live" ? [true, basis.activationId] : [false, null];
  const { rows } = await guarded(db.query(readDiffering, [settings.id, settings.digest, ...activation, snapshot.id]));
  return (rows as { readonly differing: "settings" | "basis" | null }[])[0]?.differing ?? undefined;
}
