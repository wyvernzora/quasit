import type { Client, PoolClient } from "pg";
import { expect, vi } from "vitest";

import { inTransaction } from "../../../dist/durable/admission/transaction.js";
import { decideSlot, type LiveSchedule, type SlotJoining } from "../../../src/store/schedules/decide.js";
import type { Queryable } from "../../../src/store/queryable.js";
import type { ScheduledSlot } from "../../../src/store/schedules/slot.js";
import { scheduleOf } from "../../../src/triggers/schedule-settings.js";
import { type decisions, runNamed } from "../durable/decisions.js";

import { polledWorkspace } from "./polls.js";

export const second = 1000;
export const minute = 60 * second;
export const noon = Date.parse("2027-01-01T12:00:00.000Z");

export const scheduleNamed = (cron: string) =>
  scheduleOf(undefined, { cron }, (code, field, rule) => new Error(`${code} ${field}: ${rule}`));

/** A slot of the automation, for the timer that it has at first unless another is given. */
export const slotAt = (at = noon, timerGeneration = 5n): ScheduledSlot => ({
  ...{ automationId: "automation-1", timerGeneration, at },
});

const waiting = `SELECT FROM pg_stat_activity
  WHERE datname = current_database() AND wait_event_type = 'Lock'`;

interface Deciding extends Partial<Pick<SlotJoining, "available" | "enqueue">> {
  readonly database?: Parameters<typeof inTransaction>[0];
}

const insertAdmission = `INSERT INTO quasit_run_admission (run_id, digest, origin, activation_id, snapshot_id, settings_id,
  validation_id, root_task_id, workflow_id, selectors, admitted_at)
SELECT $1, repeat('0', 64), 'trigger', id, snapshot_id, settings_id, validation_id, 'tidy', 'automation-1', '', 0
FROM quasit_activation`;

/** Have a run of the automation be admitted, by something that no run could be executed by. */
export const admitMadeUp = (session: Queryable, runId: string) => session.query(insertAdmission, [runId]);

/** What is kept of the automation if its target is refused. */
export const scheduleFacts = { name: "Tidy up", targetId: "tidy" };

/**
 * The workspace of the tests of polls, whose automation has a schedule for every minute without overlap. It is a second
 * after noon, by a clock of the tests that hides the one of Postgres.
 */
export async function scheduledWorkspace(url: string, opening: Pick<ReturnType<typeof decisions>, "openStores">) {
  const workspace = await polledWorkspace(url, opening);
  const { pool } = workspace;
  // The ID of a run follows from its slot, so the tests of a file would find each other's.
  await pool.query("TRUNCATE dbos.workflow_status CASCADE");
  await pool.query(`CREATE TABLE test_clock (ms double precision NOT NULL);
    INSERT INTO test_clock VALUES (${String(noon + second)});
    CREATE FUNCTION clock_timestamp() RETURNS timestamptz LANGUAGE sql
    AS $$ SELECT timestamptz 'epoch' + ms * interval '1 millisecond' FROM test_clock $$`);
  await pool.query(`INSERT INTO quasit_task_version VALUES ('tidy-v1', 'tidy', 'typescript', '', '');
    INSERT INTO quasit_snapshot_task SELECT id, 'tidy', 'tidy-v1' FROM quasit_snapshot;
    INSERT INTO quasit_label (kind, id, name, actor, code_seq) VALUES ('task', 'tidy', 'Tidy the files', 'someone', 0)`);
  // Postgres looks in its own schema first unless the path names it.
  const onTestClock = (session: Client | PoolClient) =>
    session.query("SELECT set_config('search_path', current_schema() || ', pg_catalog', false)");
  await onTestClock(workspace.session);
  const everyMinute = { schedule: scheduleNamed("* * * * *"), overlap: false, facts: scheduleFacts };
  const live: { now: LiveSchedule | undefined } = { now: everyMinute };
  const present: SlotJoining["present"] = () => Promise.resolve(live.now);

  return {
    ...workspace,
    live,
    present,
    onTestClock,
    /** Resolves once a session waits for what another one has locked. */
    blocked: () =>
      vi.waitFor(async () => {
        expect((await pool.query(waiting)).rowCount).toBe(1);
      }, 5_000),
    setClock: (ms: number) => pool.query("UPDATE test_clock SET ms = $1", [ms]),
    /** Change the row of the automation, as an activation could. */
    change: (sql: string) => pool.query(`UPDATE quasit_workflow_guard SET ${sql}`),
    takeOver: async () => {
      const next = await workspace.takeOver();
      await onTestClock(next.session);
      return next;
    },
    /** Decide a slot whose run can start, unless anything else is given. */
    decide: (slot = slotAt(), { database = workspace.database, ...given }: Deciding = {}) =>
      inTransaction(database, ({ db, enqueue }) =>
        decideSlot(db, slot, {
          present,
          available: () => Promise.resolve({ kind: "open" }),
          enqueue: async (session, runId) => {
            await admitMadeUp(session, runId);
            await enqueue(runNamed(runId), "input");
          },
          ...given,
        }),
      ),
  };
}

export type ScheduledWorkspace = Awaited<ReturnType<typeof scheduledWorkspace>>;
