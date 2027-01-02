import { expect, it, vi } from "vitest";

import { decisions } from "../../support/durable/decisions.js";
import { aged, expiring, isGone, rowsNaming } from "../../support/saved/expiring.js";
import { isFree, startOfAutomation } from "../../support/saved/occupying.js";
import { carryingOut, queued, type RunningWorkspace } from "../../support/saved/run-host.js";
import { failureCounts, telling, tellingWith, tellingWorkspace } from "../../support/saved/telling.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const patience = { timeout: 20_000, interval: 20 };

/** What else can name a run of an automation, which this one has nothing of by itself. */
const more = [
  "INSERT INTO quasit_run_cancellation VALUES ($1, 'ada', 5, 'lost')",
  "INSERT INTO quasit_run_interruption VALUES ($1, 5, 'timeout', 1, '0', 1)",
  "INSERT INTO quasit_run_wait VALUES (gen_random_uuid(), $1, '0/0', 1, 'time', 5, 6)",
  "INSERT INTO quasit_model_spend VALUES ('run', $1, '0', 0, 't', 'r', 'p', 'm', 5, NULL, 5)",
  `INSERT INTO quasit_schedule_start SELECT run_id, workflow_id, 1, admitted_at FROM quasit_run_admission
    WHERE run_id = $1`,
  `INSERT INTO quasit_cursor SELECT workflow_id, 'source', 0, activation_id, '' FROM quasit_run_admission
    WHERE run_id = $1 ON CONFLICT DO NOTHING`,
  `INSERT INTO quasit_poll_attempt (decision_id, reservation, workflow_id, source_id, target_id, origin, activation_id,
      action_generation, timer_generation, binding, stream, cursor_revision, owner_generation, reserved_at, disposition,
      decided_at, run_id)
    SELECT admitted_at, admitted_at, workflow_id, 'source', 'target', 'timer', activation_id, 1, 1, '', '', 0, 0, 5,
      'admitted', 5, run_id FROM quasit_run_admission WHERE run_id = $1`,
];

/** Start the automation, whose run fails, and have all that can name a run name this one. */
async function failedRun(workspace: RunningWorkspace, runs: Awaited<ReturnType<typeof carryingOut>>["runs"]) {
  const runId = await queued(workspace, startOfAutomation(workspace));
  await expect(runs.result(runId)).rejects.toThrow();
  await isFree(workspace);
  for (const statement of more) {
    await workspace.pool.query(statement, [runId]);
  }
  return runId;
}

/** The tables with a column that is there for the ID of a run of saved tasks. */
async function tablesNamingRuns({ pool }: RunningWorkspace) {
  const { rows } = await pool.query(`SELECT DISTINCT table_name AS name
    FROM information_schema.columns WHERE table_schema = current_schema() AND column_name ~ '(run|run_id|execution_id|subject)$'
      AND table_name <> 'quasit_failure_episode' ORDER BY name`);
  return (rows as { name: string }[]).map(({ name }) => name);
}

withPostgres("a run that is old", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("goes with all that names it, and one a day too young keeps everything", async () => {
    const workspace = await tellingWorkspace(url(), opening);
    await workspace.setAutomation({ taskId: workspace.taskOf("throwing") });
    const { runs } = await carryingOut(workspace);
    const notices = telling(tellingWith(workspace.requesting, opening.library()));
    const old = await failedRun(workspace, runs);
    const young = await failedRun(workspace, runs);
    notices.look();
    await expect
      .poll(() => failureCounts(workspace), patience)
      .toMatchObject({ stored: 2, decided: 2, unseen: expect.any(Number) as number });
    await aged(workspace, old, 62);
    await aged(workspace, young, 60);
    const placesOf = (rows: Awaited<ReturnType<typeof rowsNaming>>) => [...new Set(rows.map(({ place }) => place))];
    const before = placesOf(await rowsNaming(workspace, old));
    const ofYoung = await rowsNaming(workspace, young);
    expect(before.filter(place => place.startsWith("quasit_"))).toEqual(await tablesNamingRuns(workspace));
    expect(placesOf(ofYoung)).toEqual(before);

    const { log } = expiring(workspace, { isUnderWay: runId => runs.isUnderWay(runId) });
    await isGone(workspace, old);
    expect(placesOf(await rowsNaming(workspace, old))).toEqual(["quasit_model_spend", "quasit_poll_attempt"]);
    expect(await rowsNaming(workspace, young)).toEqual(ofYoung);
    await expect.poll(() => log, patience).toEqual([{ level: "info", msg: "old runs deleted", count: 1 }]);
  });
});
