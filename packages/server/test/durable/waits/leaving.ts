import { randomUUID } from "node:crypto";

import { DBOS } from "@dbos-inc/dbos-sdk";
import type { Pool } from "pg";
import { expect, onTestFinished, vi } from "vitest";

import { refuseLostInStep } from "../../../dist/durable/library.js";
import type { Reading } from "../../../dist/durable/patient-read.js";
import { leaveForWait } from "../../../dist/durable/waits/leave.js";
import type { MovingHost } from "../../../dist/durable/waits/move.js";
import { type NewWait, readWait } from "../../../dist/store/waits/store.js";
import { unhurried } from "../../support/durable/cancelling.ts";
import { patience } from "../../support/durable/hosted.ts";
import { launchedLibrary } from "../../support/durable/library.ts";
import { storedRun } from "../../support/durable/recorded.ts";
import { type DurableWorker, ownBodies } from "../../support/durable/worker.ts";
import { databaseUrl, openPool } from "../../support/store/database.js";

export const newWait = (runId: string): NewWait => ({
  id: `wait of ${runId}`,
  runId,
  path: "0/1",
  position: 1,
  kind: "time",
  beganAt: 1_700_000_000_123,
  dueAt: 1_700_000_600_123,
});

export const openWait = { outcome: null, endedAt: null, runEnd: null, actor: null, answer: null, resumedAt: null };

export const left = { state: "left" };

interface Leaving {
  readonly closing?: AbortSignal;
  readonly host?: (pool: Pool) => Partial<MovingHost>;
  /** Done in the step, right before the run leaves. */
  readonly first?: (id: string, pool: Pool) => Promise<unknown>;
}

/**
 * Start a run that does one step and leaves inside of its second. Once its wait has ended it goes on there, and ends.
 * `outcome` is what came of leaving, and `after` what the check of the owner then threw. A run that stays goes on.
 */
export async function startLeaving({ database, runs }: DurableWorker, leaving: Leaving = {}) {
  const pool = openPool(databaseUrl(database));
  const id = randomUUID();
  const wait = newWait(id);
  const first = vi.fn(() => Promise.resolve(1));
  let attempts = 0;
  const outcome = Promise.withResolvers<unknown>();
  const after = Promise.withResolvers<unknown>();
  const leave = async () => {
    await leaving.first?.(id, pool);
    const host = { sessions: pool, library: launchedLibrary(), ...leaving.host?.(pool) };
    const reading: Reading = {
      schedule: { soonMs: [20], slowMs: 20 },
      log: () => undefined,
      closing: leaving.closing ?? unhurried(),
    };
    await leaveForWait(host, wait, reading).then(outcome.resolve, (error: unknown) => {
      outcome.resolve(error);
      throw error;
    });
    await refuseLostInStep(id).catch((error: unknown) => {
      after.resolve(error);
      throw error;
    });
    after.resolve("the run is still its own");
  };
  const second = async () => {
    attempts += 1;
    await (attempts === 1 && leave());
  };
  ownBodies.set(id, async () => {
    await DBOS.runStep(first, { name: "first" });
    await DBOS.runStep(second, { name: "second" });
    return "went on";
  });
  onTestFinished(async () => {
    await runs().cancel(id);
    // What goes on of it looks at its own body no more, but it may still ask the database.
    await expect.poll(() => runs().isUnderWay(id), patience).toBe(false);
    ownBodies.delete(id);
    await pool.end();
  });
  runs().ready();
  await runs().start({ id, input: id, timeoutMs: 600_000, attributes: {} });
  return {
    id,
    wait,
    pool,
    first,
    outcome: outcome.promise,
    after: after.promise,
    row: () => readWait(pool, wait.id),
    place: () => placeOf(database, id),
  };
}

/** Where the library has the run. */
export async function placeOf(database: string, id: string) {
  const run = await storedRun(database, id);
  return { status: run?.status, queue: run?.queue_name, claim: run?.owner_xid };
}

export const waitingPlace = { status: "ENQUEUED", queue: "waiting-runs", claim: null };
