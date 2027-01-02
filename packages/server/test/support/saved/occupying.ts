import { Cron } from "croner";
import { expect, vi } from "vitest";

import type { HostTool, ToolSource } from "@quasit/core";

import { askToCancel } from "../../../dist/durable/cancellation/request.js";
import { admitStart } from "../../../dist/saved/start/admit.js";
import { prepareStart } from "../../../dist/saved/start/prepare.js";
import { slotOf } from "../../../dist/saved/start/slot.js";
import { databaseNow } from "../../../dist/store/saved/operations/live.js";
import { postgresOccupancyStore } from "../../../dist/store/occupancy/store.js";
import { decideSlot } from "../../../dist/store/schedules/decide.js";
import { scheduledRunId } from "../../../dist/store/schedules/slot.js";
import type { Start } from "../../../src/saved/start/start.js";
import { principal } from "../durable/saves.js";

import { launched, otherProcess, queued, type RunningWorkspace, runningWorkspace } from "./run-host.js";
import type { StartingWorkspace } from "./starting.js";

const patience = { timeout: 20_000, interval: 20 };

/** What the automation of this task comes to under its settings, but that it is due each second. */
const everySecond = (taskId: string) => ({
  ...{ schedule: new Cron("* * * * * *"), overlap: false },
  facts: { name: "daily", targetId: taskId },
});

/** Have the timer of the automation start a run of this task for the present second. Answers its ID. */
export async function scheduledRun(workspace: StartingWorkspace, taskName: string) {
  const { pool, requesting, setAutomation, taskOf, automationId } = workspace;
  const taskId = taskOf(taskName);
  await setAutomation({ taskId });
  await pool.query("UPDATE quasit_workflow_guard SET effective_at = 0");
  const { rows } = await pool.query("SELECT timer_generation AS timer FROM quasit_workflow_guard");
  const [{ timer }] = rows as [{ timer: string }];
  const at = Math.floor(Date.now() / 1000) * 1000;
  const slot = { automationId, timerGeneration: BigInt(timer), at };
  const runId = scheduledRunId(slot);
  const prepared = await prepareStart(requesting, runId, { kind: "schedule", automationId, at });
  const decided = await requesting.transact(transaction =>
    decideSlot(transaction.db, slot, {
      present: () => Promise.resolve(everySecond(taskId)),
      ...slotOf(transaction, requesting, prepared, Infinity),
    }),
  );
  expect(decided).toMatchObject({ decision: { disposition: "admitted", runId } });
  return runId;
}

/** As if it were first claimed a minute from now, which the library knows by the time at which the run is to end. */
export const makeLate = ({ pool }: RunningWorkspace, runId: string) =>
  pool.query(
    `UPDATE dbos.workflow_status SET workflow_deadline_epoch_ms = workflow_timeout_ms + $2
    WHERE workflow_uuid = $1`,
    [runId, Date.now() + 60_000],
  );

/** When the run occupied its automation, in the order of its phases. */
export async function segmentsOf({ pool }: Pick<RunningWorkspace, "pool">, runId: string) {
  const { rows } = await pool.query(
    `SELECT phase, generation, start_at AS "startAt", end_at AS "endAt" FROM quasit_workflow_occupancy
    WHERE execution_id = $1 ORDER BY generation, array_position(ARRAY['queued', 'running', 'draining'], phase)`,
    [runId],
  );
  return rows as { phase: string; generation: number; startAt: number; endAt: number | null }[];
}

/** A start of the automation by a person. */
export const startOfAutomation = ({ automationId }: Pick<RunningWorkspace, "automationId">): Start => ({
  ...{ kind: "automation", automationId, actor: principal },
});

/** An installation whose automation sends a letter, with a run of it that waits. */
export async function waiting(...installation: Parameters<typeof runningWorkspace>) {
  const workspace = await runningWorkspace(...installation);
  await workspace.setAutomation({ taskId: workspace.taskOf("errand") });
  return { workspace, runId: await queued(workspace, startOfAutomation(workspace)) };
}

/** What would come of another start of the automation, which is undone. */
export async function another(workspace: RunningWorkspace) {
  const { prepared, requesting } = workspace;
  const run = await prepared(startOfAutomation(workspace));
  const states: string[] = [];
  const admitting = requesting.transact(async transaction => {
    states.push((await admitStart(transaction, requesting, run)).state);
    throw new Error("Undone");
  });
  await expect(admitting).rejects.toThrow("Undone");
  return states[0];
}

/** What keeps a run out that was due at this instant, even where the runs of the automation may overlap. */
export async function keptOut({ pool, automationId }: RunningWorkspace, dueAt: number) {
  const check = { overlap: true, now: await databaseNow(pool), dueAt };
  const blocker = await postgresOccupancyStore(pool).blocker(automationId, check);
  return blocker && `${blocker.phase} ${String(blocker.generation)}`;
}

/** Resolves once another start of the automation would be admitted, which it is at the latest with the next pass. */
export const isFree = (workspace: RunningWorkspace) => expect.poll(() => another(workspace), patience).toBe("admitted");

/** Ask that the run be cancelled. */
export const askToStop = ({ pool }: RunningWorkspace, runId: string) =>
  askToCancel(pool, { runId, actor: principal, signal: new AbortController().signal });

/** How the library has the run, and when it stored how it ended. */
export async function libraryRow({ pool }: RunningWorkspace, runId: string) {
  const { rows } = await pool.query(
    'SELECT *, completed_at::float8 AS "endedAt" FROM dbos.workflow_status WHERE workflow_uuid = $1',
    [runId],
  );
  return (rows as { status: string; endedAt: number | null }[])[0];
}

/** As if the clock of the database had been an hour ahead as the run ended. */
const aheadThen = "UPDATE dbos.workflow_status SET completed_at = completed_at + 3600000 WHERE workflow_uuid = $1";

const killedBeforeStep = (step: number) => async (workspace: RunningWorkspace, runId: string) => {
  const other = await otherProcess(workspace);
  await other.ask("cut", runId, { before: step });
  await other.ask("ready");
  await expect.poll(() => other.ask("reached", runId), patience).toBeDefined();
  await other.kill();
};

/** Where a process is killed that had taken the run off its queue. */
export const killPoints = {
  async "before it is entered"(workspace: RunningWorkspace, runId: string) {
    const other = await otherProcess(workspace);
    await expect.poll(() => libraryRow(workspace, runId), patience).toMatchObject({ status: "PENDING" });
    await other.kill();
  },
  "after it is entered": killedBeforeStep(0),
  "after it has saved a step": killedBeforeStep(1),
  async "after its end is stored"(workspace: RunningWorkspace, runId: string) {
    const holder = await workspace.pool.connect();
    // Nobody can end what it occupies.
    workspace.server.present.onSend = async () => {
      await holder.query("BEGIN; SELECT FROM quasit_workflow_guard FOR UPDATE");
    };
    const other = await otherProcess(workspace);
    await other.ask("ready");
    await expect.poll(() => libraryRow(workspace, runId), patience).toMatchObject({ status: "SUCCESS" });
    await other.kill();
    holder.release(true);
    await workspace.pool.query(aheadThen, [runId]);
  },
};

/** Have each call of a connection keep it, once it is over for who made it, until `letGo` is called. */
function keepingConnections({ connections }: Awaited<ReturnType<typeof launched>>) {
  const { promise: isLetGo, resolve: letGo } = Promise.withResolvers<undefined>();
  const keeping = (tool: HostTool): HostTool => ({
    ...tool,
    execute: (...given) => tool.execute(...given).finally(() => isLetGo),
  });
  const lease = connections.lease.bind(connections);
  vi.spyOn(connections, "lease").mockImplementation(ids => {
    const held = lease(ids);
    const list = (source: ToolSource) => async (signal: AbortSignal) => (await source.list(signal)).map(keeping);
    return { ...held, sources: held.sources.map(source => ({ ...source, list: list(source) })) };
  });
  return letGo;
}

/** Cancel the run as it sends a letter. Its connection stays held until `letGo`, and `dueAt` is an instant before. */
export async function cancelledWhileSending(workspace: RunningWorkspace, runId: string) {
  workspace.server.present.onSend = async () => {
    await askToStop(workspace, runId);
    await new Promise(() => undefined);
  };
  const carrying = await launched(workspace);
  const letGo = keepingConnections(carrying);
  carrying.runs.ready();
  await expect(carrying.runs.result(runId)).rejects.toThrow("cancelled");
  return { letGo, dueAt: await databaseNow(workspace.pool) };
}
