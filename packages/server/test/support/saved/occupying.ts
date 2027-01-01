import { Cron } from "croner";
import { expect } from "vitest";

import { prepareStart } from "../../../dist/saved/start/prepare.js";
import { slotOf } from "../../../dist/saved/start/slot.js";
import { decideSlot } from "../../../dist/store/schedules/decide.js";
import { scheduledRunId } from "../../../dist/store/schedules/slot.js";

import type { RunningWorkspace } from "./run-host.js";

/** What the workflow of this task comes to under its settings, but that it is due each second. */
const everySecond = (taskId: string) => ({
  ...{ schedule: new Cron("* * * * * *"), overlap: false },
  facts: { name: "daily", target: { id: taskId, name: "errand" } },
});

/** Have the timer of the workflow start a run of this task for the present second. Answers its ID. */
export async function scheduledRun(workspace: RunningWorkspace, taskName: string) {
  const { pool, requesting, setWorkflow, taskOf, workflowId } = workspace;
  const taskId = taskOf(taskName);
  await setWorkflow({ taskId });
  await pool.query("UPDATE quasit_workflow_guard SET effective_at = 0");
  const { rows } = await pool.query("SELECT timer_generation AS timer FROM quasit_workflow_guard");
  const [{ timer }] = rows as [{ timer: string }];
  const at = Math.floor(Date.now() / 1000) * 1000;
  const slot = { workflowId, timerGeneration: BigInt(timer), at };
  const runId = scheduledRunId(slot);
  const prepared = await prepareStart(requesting, runId, { kind: "schedule", workflowId, at });
  const decided = await requesting.transact(transaction =>
    decideSlot(transaction.db, slot, {
      present: () => Promise.resolve(everySecond(taskId)),
      ...slotOf(transaction, requesting, prepared, Infinity),
    }),
  );
  expect(decided).toMatchObject({ decision: { disposition: "admitted", runId } });
  return runId;
}

/** When the run occupied its workflow, in the order of its phases. */
export async function segmentsOf({ pool }: Pick<RunningWorkspace, "pool">, runId: string) {
  const { rows } = await pool.query(
    `SELECT phase, generation, start_at AS "startAt", end_at AS "endAt" FROM quasit_workflow_occupancy
    WHERE execution_id = $1 ORDER BY generation, array_position(ARRAY['queued', 'running', 'draining'], phase)`,
    [runId],
  );
  return rows as { phase: string; generation: number; startAt: number; endAt: number | null }[];
}
