import { lockedRun, unfinishedStatuses } from "../../durable/cancellation/run-row.js";
import { postgresOccupancyStore } from "../../store/occupancy/store.js";
import type { Queryable } from "../../store/queryable.js";
import { lockGuard } from "../../store/saved/operations/guard.js";
import { databaseNow } from "../../store/saved/operations/live.js";

/** A run and the automation that it occupies, or did. */
export interface Place {
  readonly runId: string;
  readonly automationId: string;
}

/**
 * Lock the automation and then the run until the transaction ends, and answer how the run occupies it now. Undefined if
 * it does not, or if there is no such run. Every transaction that writes what a run occupies locks the two in this
 * order: a change of the run waits for its row while it holds what an activation waits for that has the automation.
 */
export async function lockedPlace(session: Queryable, { runId, automationId }: Place) {
  await lockGuard(session, automationId);
  const run = await lockedRun(session, runId);
  const segment = await postgresOccupancyStore(session).latest(automationId, { kind: "run", id: runId });
  if (!run || segment?.endAt !== null) {
    return undefined;
  }
  // The database's clock can have been set back since.
  const now = Math.max(await databaseNow(session), segment.startAt);
  return { segment, now, epoch: run.epoch, isOver: !unfinishedStatuses.includes(run.status) };
}

export type LockedPlace = NonNullable<Awaited<ReturnType<typeof lockedPlace>>>;

/** End what a run occupies, of which nothing goes on. */
export const giveBack = (session: Queryable, { segment, now }: LockedPlace) =>
  postgresOccupancyStore(session).close(segment.automationId, segment, { terminalAt: now, settledAt: now });
