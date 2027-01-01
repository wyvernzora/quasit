import type { Cron } from "croner";

import { type OccurrenceBounds, type Suppression, suppressionOf } from "../../triggers/occurrences.js";
import type { Queryable } from "../queryable.js";

import { readBounds } from "./records.js";

export interface PreviewedSlot {
  readonly at: number;
  /** Why the workflow will not fire for it, as for one decided before the clock went back. */
  readonly suppressedBy?: Suppression;
}

/**
 * The next slots that the schedule names after now, and what was stored that holds any of them back. That can be all of
 * them, and then `bounds` tell up to where. To set the schedule anew lifts only what is `not_in_effect`.
 */
export async function previewSlots(
  db: Queryable,
  { workflowId, schedule }: { readonly workflowId: string; readonly schedule: Cron },
  count: number,
): Promise<{ readonly bounds: OccurrenceBounds; readonly slots: readonly PreviewedSlot[] }> {
  const bounds = await readBounds(db, workflowId);
  const slots = schedule.nextRuns(count, new Date(bounds.now)).map(time => {
    const at = time.getTime();
    const suppressedBy = suppressionOf(at, bounds);
    return { at, ...(suppressedBy && { suppressedBy }) };
  });
  return { bounds, slots };
}
