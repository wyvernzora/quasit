import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, expect, onTestFinished, vi } from "vitest";

import { type FailureEvent, failureEventTables } from "../../../src/store/notices/events.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { applyLabelSchema } from "../../../src/store/saved/labels/schema.js";
import { openPool, withPostgres } from "../../support/store/database.js";

const readEvents = `SELECT kind, subject, episode, reason, occurred_at AS "occurredAt" FROM quasit_failure_event
ORDER BY kind, subject, episode`;
const readFacts = `SELECT failed_task_id AS "failedTaskId", task, source, workflow_id AS "automationId", name
FROM quasit_failure_event`;
const readEpisodes = "SELECT kind, subject, episode, failing FROM quasit_failure_episode ORDER BY kind, subject";

/** The sessions of callers that report failures, and what they stored. */
export interface Reporters {
  /** A session in a transaction, which is rolled back if the test leaves it open. */
  begin: () => Promise<PoolClient>;
  /** Do `work` in a transaction of its own that holds the guard, and commit it. */
  committed: <T>(work: (session: Queryable) => Promise<T>) => Promise<T>;
  /** Take the lock that stands for the caller's hold of whatever it reports on. */
  guard: (session: Queryable) => Promise<unknown>;
  /** Wait until a session is blocked by another. */
  someoneWaits: () => Promise<unknown>;
  /** Close every connection and open others, as a new process does. */
  restart: () => Promise<void>;
  events: () => Promise<FailureEvent[]>;
  /** What is kept with them for a notice. */
  facts: () => Promise<unknown[]>;
  episodes: () => Promise<unknown[]>;
}

/** What was started, and the automation that started it. */
export const triage = { id: "t1", name: "mail/triage" };
export const mail = { name: "Mail", target: triage, source: { id: "s1", name: "mail/new" } };

export function withReporters(name: string, tests: (reporters: Reporters) => void) {
  withPostgres(name, url => {
    let pool: Pool;

    async function open() {
      pool = openPool(url());
      await pool.query(failureEventTables);
      await applyLabelSchema(pool);
    }

    beforeAll(async () => {
      await open();
      await pool.query("CREATE TABLE guard AS SELECT 1 AS id");
    });
    beforeEach(() => pool.query("TRUNCATE quasit_failure_event, quasit_failure_episode"));
    afterAll(() => pool.end());

    async function begin() {
      const session = await pool.connect();
      onTestFinished(async () => {
        await session.query("ROLLBACK");
        session.release();
      });
      await session.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      return session;
    }

    const guard = (session: Queryable) => session.query("SELECT FROM guard FOR UPDATE");

    async function committed<T>(work: (session: Queryable) => Promise<T>) {
      const session = await pool.connect();
      try {
        await session.query("BEGIN ISOLATION LEVEL READ COMMITTED");
        await guard(session);
        const result = await work(session);
        await session.query("COMMIT");
        return result;
      } finally {
        // A session that is still in its transaction is not used again.
        session.release(true);
      }
    }

    const waiting = "SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'";

    tests({
      begin,
      committed,
      guard,
      someoneWaits: () =>
        vi.waitFor(
          async () => {
            expect((await pool.query(waiting)).rowCount).toBe(1);
          },
          { timeout: 10_000 },
        ),
      async restart() {
        await pool.end();
        await open();
      },
      events: async () => (await pool.query(readEvents)).rows as FailureEvent[],
      facts: async () => (await pool.query(readFacts)).rows as unknown[],
      episodes: async () => (await pool.query(readEpisodes)).rows as unknown[],
    });
  });
}
