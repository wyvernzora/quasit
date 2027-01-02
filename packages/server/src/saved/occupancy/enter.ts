import { CancellationRequestedError } from "../../durable/cancellation/requested.js";
import { decide } from "../../durable/cancellation/transaction.js";
import { holdOwner, OwnerLostError, ownerBetweenSteps, type RunOwner } from "../../durable/changes/owner.js";
import type { Sessions } from "../../durable/changes/transaction.js";
import { awaitRunTime } from "../../durable/journal/workflow-time.js";
import { isPassingCheck, type Reading, readPatiently, refuseStopped } from "../../durable/patient-read.js";
import { isPassing } from "../../store/failure.js";
import { UnknownCommitError } from "../../store/lock/decision.js";
import { postgresOccupancyStore } from "../../store/occupancy/store.js";
import type { Queryable } from "../../store/queryable.js";
import { lockGuard } from "../../store/saved/operations/guard.js";
import { databaseNow } from "../../store/saved/operations/live.js";
import { decideFirstEntry, type FirstClaim, type FirstEntry } from "../../store/schedules/start.js";
import { refuseUnadmitted, type TakenRun } from "../host/taken.js";
import { refusalIn, RunRefusal } from "../read/refusal.js";

interface Entering {
  readonly run: TakenRun;
  readonly automationId: string;
  readonly owner: RunOwner;
  /** Of a run that a schedule started. */
  readonly firstClaim: Pick<FirstClaim, "at" | "firstClaimAt"> | undefined;
}

const waiting = { msg: "run waiting to enter its automation", code: "occupancy_unavailable" };

const isPassingEntry = (error: unknown) =>
  error instanceof UnknownCommitError || isPassing(error) || isPassingCheck(error);

/**
 * The guard first, as in all that writes what a run occupies: whoever holds the row of a run is waited for by its
 * changes, which hold what an activation waits for that has the guard. Made again, also after an unknown commit, this
 * finds the run entered and answers the same.
 */
async function enterIn(
  session: Queryable,
  { run, automationId, owner, firstClaim }: Entering,
): Promise<FirstEntry["disposition"]> {
  const { id } = run;
  await lockGuard(session, automationId);
  await holdOwner(session, owner);
  await refuseUnadmitted(run, session);
  const { disposition } =
    firstClaim === undefined
      ? ({ disposition: "run" } as const)
      : await decideFirstEntry(session, { runId: id, automationId, ...firstClaim });
  const occupancy = postgresOccupancyStore(session);
  const segment = await occupancy.latest(automationId, { kind: "run", id });
  if (segment?.endAt !== null) {
    throw new RunRefusal("no_place");
  }
  // The database's clock can have been set back since.
  const at = Math.max(await databaseNow(session), segment.startAt);
  await occupancy.enter(automationId, { runId: id, generation: segment.generation }, at);
  return disposition;
}

/**
 * Let a run that has saved nothing run in its automation, and answer whether it is to do anything. Waits for a database
 * that is away. Rejects if the runs close, if the library stops the run or if it is not as it was admitted.
 *
 * A run that somebody asked to cancel is not entered. It goes on here, since to fail would end it before that is
 * decided, and is stopped by the look for such a request that comes before it begins.
 */
export async function enterAutomation(
  sessions: Sessions,
  { run, automationId }: Pick<Entering, "run" | "automationId">,
  reading: Reading,
): Promise<FirstEntry["disposition"]> {
  const { id, body } = run;
  const owner = ownerBetweenSteps(id);
  const { start } = body;
  const firstClaim =
    start.kind === "schedule" ? { at: start.at, firstClaimAt: (await awaitRunTime(id, reading)).claimedAt } : undefined;
  const work = (session: Queryable) => enterIn(session, { run, automationId, owner, firstClaim });
  const read = () => decide(sessions, { signal: reading.closing, work });
  try {
    return await readPatiently(id, { read, isPassing: isPassingEntry, waiting }, reading);
  } catch (error) {
    if (error instanceof CancellationRequestedError) {
      return "run";
    }
    if (error instanceof OwnerLostError) {
      await refuseStopped(id, reading);
    }
    throw refusalIn(error) ?? error;
  }
}
