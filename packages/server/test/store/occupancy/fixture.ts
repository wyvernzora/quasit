import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach } from "vitest";

import { occupancySchema } from "../../../src/store/occupancy/schema.js";
import type { Segment } from "../../../src/store/occupancy/segment.js";
import { postgresOccupancyStore } from "../../../src/store/occupancy/store.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { openPool, withPostgres } from "../../support/store/database.js";

export const automationId = "wf";
export const poll = { kind: "poll", id: "poll-1", generation: 0 } as const;
export const run = { kind: "run", id: "run-1", generation: 0 } as const;
export const noon = Date.UTC(2030, 0, 1, 12);
export const second = 1000;
export const conflict = "Occupancy transition conflicts with what is recorded";

export type Store = ReturnType<typeof postgresOccupancyStore>;

export async function begin(client: PoolClient) {
  await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
  await client.query("SELECT FROM guard WHERE workflow_id = $1 FOR UPDATE", [automationId]);
}

async function guardedly<T>(work: (store: Store) => Promise<T>, client: PoolClient) {
  await begin(client);
  try {
    const result = await work(postgresOccupancyStore(client));
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

async function segments(db: Queryable) {
  const { rows } = await db.query(`SELECT execution_id AS id, phase, start_at AS "startAt", end_at AS "endAt"
    FROM quasit_workflow_occupancy ORDER BY start_at, end_at NULLS LAST`);
  return (rows as Segment[]).map(({ id, phase, startAt, endAt }) => [id, phase, startAt, endAt]);
}

export interface Sessions {
  readonly pool: Pool;
  readonly session: PoolClient;
  readonly rival: PoolClient;
}

function occupancyWorld(sessions: () => Sessions) {
  const inGuard = <T>(work: (store: Store) => Promise<T>, client = sessions().session) => guardedly(work, client);
  return {
    sessions,
    /** Do the work in one transaction that holds the automation's guard. */
    guardedly: inGuard,
    /** The phase that blocks a start now, or one due earlier. */
    blocking: (overlap: boolean, now: number, dueAt?: number) =>
      inGuard(async store => (await store.blocker(automationId, { overlap, now, ...(dueAt && { dueAt }) }))?.phase),
    segments: (db: Queryable = sessions().pool) => segments(db),
  };
}

/** Describe tests of one automation with an empty occupancy and a guard row, each on two sessions. */
export function withOccupancy(name: string, tests: (world: ReturnType<typeof occupancyWorld>) => void) {
  withPostgres(name, url => {
    let sessions: Sessions;

    beforeAll(async () => {
      const pool = openPool(url());
      await pool.query(occupancySchema);
      await pool.query("CREATE TABLE guard (workflow_id text PRIMARY KEY, generation integer NOT NULL)");
      sessions = { pool, session: await pool.connect(), rival: await pool.connect() };
    });

    afterAll(async () => {
      sessions.session.release();
      sessions.rival.release();
      await sessions.pool.end();
    });

    beforeEach(async () => {
      // A test that failed inside its transaction still holds the locks that the truncation waits for.
      await sessions.session.query("ROLLBACK");
      await sessions.pool.query("TRUNCATE quasit_workflow_occupancy, guard");
      await sessions.pool.query("INSERT INTO guard VALUES ($1, 1)", [automationId]);
    });

    tests(occupancyWorld(() => sessions));
  });
}
