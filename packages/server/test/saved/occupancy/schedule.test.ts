import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect, it, vi } from "vitest";

import { listClassifiedRuns } from "../../../dist/durable/history/summary/list.js";
import { postgresInterruptionStore } from "../../../dist/store/interruptions/store.js";
import { scheduleSkips } from "../../../dist/store/schedules/start.js";
import { decisions } from "../../support/durable/decisions.js";
import { isFree, scheduledRun, segmentsOf } from "../../support/saved/occupying.js";
import { carryingOut, runningWorkspace } from "../../support/saved/run-host.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const withLetter: unknown = expect.objectContaining({ sent: expect.any(Object) as unknown });
/** As if it were first claimed a minute from now, which the library knows by the time at which the run is to end. */
const makeLate = `UPDATE dbos.workflow_status SET workflow_deadline_epoch_ms = workflow_timeout_ms + $2
WHERE workflow_uuid = $1`;

withPostgres("a run that a schedule started", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it.each([
    { when: "in time", isLate: false, told: { status: "succeeded" }, output: withLetter, calls: 1 },
    { when: "too late", isLate: true, told: { status: "skipped", skipReason: "late" }, output: {}, calls: 0 },
  ])("does as it is told where it is $when", async ({ isLate, told, output: expected, calls }) => {
    const workspace = await runningWorkspace(url(), opening);
    const { pool, server } = workspace;
    const runId = await scheduledRun(workspace, "errand");
    await (isLate && pool.query(makeLate, [runId, Date.now() + 60_000]));
    const { log, output } = await carryingOut(workspace);
    expect(await output(runId)).toEqual(expected);

    const { rowCount } = await pool.query("SELECT FROM dbos.operation_outputs WHERE workflow_uuid = $1", [runId]);
    expect({ hasSteps: rowCount !== 0, isAsked: server.asked() > 0 }).toEqual({ hasSteps: !isLate, isAsked: !isLate });
    expect(server.calls).toHaveLength(calls);
    const sources = { library: DBOS, interruptions: postgresInterruptionStore(pool), db: pool };
    const { runs } = await listClassifiedRuns({ ...sources, skips: scheduleSkips(pool) }, { limit: 10 });
    expect(runs).toContainEqual(expect.objectContaining({ id: runId, ...told }));
    await isFree(workspace);
    expect(await segmentsOf(workspace, runId)).toMatchObject([{ phase: "queued" }, { phase: "running" }]);
    // A run that the other test left is taken up here too, and is not admitted here.
    expect(log).not.toContainEqual(expect.objectContaining({ runId }));
  });
});
