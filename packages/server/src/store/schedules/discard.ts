import { latestStale } from "../../triggers/occurrences.js";
import { guarded, validText } from "../failure.js";
import type { Queryable } from "../queryable.js";
import { lockHeads } from "../saved/draft/heads.js";
import { databaseNow } from "../saved/operations/live.js";

import { validInstant } from "./slot.js";

const raiseFloor = `UPDATE quasit_workflow_guard SET discarded_through = greatest(discarded_through, $2)
WHERE workflow_id = $1 RETURNING discarded_through::float8 AS floor`;

/**
 * Give up every slot of the automation up to an instant, for good and for every timer it will have, and answer up to
 * where they are given up now, or nothing if there was no such automation. That is earlier than asked for if a slot up
 * to there could still be decided, and later if more was given up before. Only decisions up to the answer may
 * be deleted.
 */
export async function discardSlots(session: Queryable, automationId: string, through: number) {
  validText(automationId);
  validInstant(through);
  await lockHeads(session);
  const upTo = Math.min(through, latestStale(await databaseNow(session)));
  const { rows } = await guarded(session.query(raiseFloor, [automationId, upTo]));
  return (rows as { readonly floor: number }[])[0]?.floor;
}
