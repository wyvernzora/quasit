import type { Cron } from "croner";

import { type OccurrenceBounds, type Suppression, suppressionOf } from "../../triggers/occurrences.js";

export interface PreviewedSlot {
  readonly at: number;
  /** Why the automation will not fire for it, as for one decided before the clock went back. */
  readonly suppressedBy?: Suppression;
}

/**
 * The next slots that the schedule names after now, and what was stored that holds any of them back. That can be all of
 * them, and then the bounds tell up to where. To set the schedule anew lifts only what is `not_in_effect`. The bounds are
 * those that the automation has in `readTimers`.
 */
export const previewSlots = (schedule: Cron, bounds: OccurrenceBounds, count: number): readonly PreviewedSlot[] =>
  schedule.nextRuns(count, new Date(bounds.now)).map(time => {
    const at = time.getTime();
    const suppressedBy = suppressionOf(at, bounds);
    return { at, ...(suppressedBy && { suppressedBy }) };
  });
