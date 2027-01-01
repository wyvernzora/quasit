import { setTimeout as sleep } from "node:timers/promises";

import { limited } from "../../durable/cancellation/limit.js";
import { lockedStatus, unfinishedStatuses } from "../../durable/cancellation/run-row.js";
import { decide } from "../../durable/cancellation/transaction.js";
import type { Sessions } from "../../durable/changes/transaction.js";
import type { Releasing } from "../../durable/occupying.js";
import { guarded } from "../../store/failure.js";
import { postgresOccupancyStore } from "../../store/occupancy/store.js";
import type { Queryable } from "../../store/queryable.js";
import { lockGuard } from "../../store/saved/operations/guard.js";
import { databaseNow } from "../../store/saved/operations/live.js";

/** A run that occupies its workflow. */
interface Place {
  readonly runId: string;
  readonly workflowId: string;
}

const pauseMs = 1_000;
/** How long one transaction may take before the pass goes on without it. */
const limitMs = 10_000;

/** Of the runs that have ended. The library gives some of them an end without telling anybody. */
const readEnded = `SELECT execution_id AS "runId", workflow_id AS "workflowId" FROM quasit_workflow_occupancy
JOIN dbos.workflow_status ON workflow_uuid = execution_id
WHERE execution_kind = 'run' AND end_at IS NULL AND status <> ALL($1::text[])`;

/** When the library stored how the run ended, by the database's clock. */
const readEnd = `SELECT completed_at::double precision AS "endedAt" FROM dbos.workflow_status WHERE workflow_uuid = $1`;

/**
 * End what the run occupies, once it has an end and nothing of it goes on. Made again, it changes nothing. As in all
 * that writes what a run occupies, the workflow is locked before the run.
 */
async function releaseIn(session: Queryable, { runId, workflowId }: Place, isUnderWay: Releasing["isUnderWay"]) {
  await lockGuard(session, workflowId);
  const status = await lockedStatus(session, runId);
  if (status === undefined || unfinishedStatuses.includes(status) || isUnderWay(runId)) {
    return;
  }
  const occupancy = postgresOccupancyStore(session);
  const segment = await occupancy.latest(workflowId, { kind: "run", id: runId });
  if (segment?.endAt !== null) {
    return;
  }
  // The database's clock can have been set back since.
  const settledAt = Math.max(await databaseNow(session), segment.startAt);
  const { rows } = await guarded(session.query(readEnd, [runId]));
  const endedAt = (rows as { endedAt: number | null }[])[0]?.endedAt;
  await occupancy.close(workflowId, segment, { terminalAt: endedAt ?? settledAt, settledAt });
}

interface Pass extends Releasing {
  readonly sessions: Sessions;
  readonly stopping: AbortSignal;
  /** The runs that the log was told of, and nothing for the read of all. */
  readonly failed: Set<string | undefined>;
}

/** Do this in a transaction. Of what fails the log is told once, without the error, which can hold anything. */
async function attempted<T>(pass: Pass, runId: string | undefined, work: (session: Queryable) => Promise<T>) {
  const { failed, log, sessions, stopping } = pass;
  try {
    const result = await limited({ stopping, limitMs }, signal => decide(sessions, { signal, work }));
    failed.delete(runId);
    return result;
  } catch {
    if (!stopping.aborted && !failed.has(runId)) {
      failed.add(runId);
      log({ level: "error", msg: "workflow not given back", code: "occupancy_unavailable", ...(runId && { runId }) });
    }
    return undefined;
  }
}

async function releaseEnded(pass: Pass) {
  const read = async (session: Queryable) =>
    (await guarded(session.query(readEnded, [unfinishedStatuses]))).rows as Place[];
  for (const place of (await attempted(pass, undefined, read)) ?? []) {
    if (!pass.isUnderWay(place.runId)) {
      await attempted(pass, place.runId, session => releaseIn(session, place, pass.isUnderWay));
    }
  }
}

/** See `Occupying`. What fails is tried again by the next pass, and by the next launch if there is none. */
export function keepReleasing(sessions: Sessions, releasing: Releasing) {
  const stopping = new AbortController();
  const pass = { ...releasing, sessions, stopping: stopping.signal, failed: new Set<string | undefined>() };
  let woken = new AbortController();
  const repeat = async () => {
    while (!stopping.signal.aborted) {
      woken = new AbortController();
      await releaseEnded(pass);
      await sleep(pauseMs, undefined, { signal: woken.signal }).catch(() => undefined);
    }
  };
  const ended = repeat();
  const look = () => {
    woken.abort();
  };
  const stop = () => {
    stopping.abort();
    look();
    return ended;
  };
  return { look, stop };
}
