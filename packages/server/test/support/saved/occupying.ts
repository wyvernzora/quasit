import { Cron } from "croner";
import { expect, vi } from "vitest";

import type { HostTool, ToolSource } from "@quasit/core";

import { askToCancel } from "../../../dist/durable/cancellation/request.js";
import { prepareStart } from "../../../dist/saved/start/prepare.js";
import { slotOf } from "../../../dist/saved/start/slot.js";
import { decideSlot } from "../../../dist/store/schedules/decide.js";
import { scheduledRunId } from "../../../dist/store/schedules/slot.js";
import type { Start } from "../../../src/saved/start/start.js";
import { principal } from "../durable/saves.js";

import type { launched, RunningWorkspace } from "./run-host.js";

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

/** A start of the workflow by a person. */
export const startOfWorkflow = ({ workflowId }: RunningWorkspace): Start => ({
  ...{ kind: "workflow", workflowId, actor: principal },
});

/** What comes of another start of the workflow. */
export async function another(workspace: RunningWorkspace) {
  const { admit, prepared } = workspace;
  return (await admit(await prepared(startOfWorkflow(workspace)))).state;
}

/** Resolves once another start of the workflow is admitted, which it is at the latest with the next pass. */
export const isFree = (workspace: RunningWorkspace) =>
  expect.poll(() => another(workspace), { timeout: 20_000, interval: 20 }).toBe("admitted");

/** Ask that the run be cancelled. */
export const askToStop = ({ pool }: RunningWorkspace, runId: string) =>
  askToCancel(pool, { runId, actor: principal, signal: new AbortController().signal });

/** When the library stored how the run ended. */
export async function endOf({ pool }: RunningWorkspace, runId: string) {
  const { rows } = await pool.query(
    "SELECT completed_at::float8 AS at FROM dbos.workflow_status WHERE workflow_uuid = $1",
    [runId],
  );
  return (rows as { at: number | null }[])[0]?.at ?? NaN;
}

/** Have each call of a connection keep it, once it is over for who made it, until `letGo` is called. */
export function keepingConnections({ installation }: Awaited<ReturnType<typeof launched>>) {
  const { promise: isLetGo, resolve: letGo } = Promise.withResolvers<undefined>();
  const keeping = (tool: HostTool): HostTool => ({
    ...tool,
    execute: (...given) => tool.execute(...given).finally(() => isLetGo),
  });
  const lease = installation.lease.bind(installation);
  vi.spyOn(installation, "lease").mockImplementation(ids => {
    const held = lease(ids);
    const list = (source: ToolSource) => async (signal: AbortSignal) => (await source.list(signal)).map(keeping);
    return { ...held, sources: held.sources.map(source => ({ ...source, list: list(source) })) };
  });
  return letGo;
}
