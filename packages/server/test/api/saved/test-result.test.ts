import { expect, it, vi } from "vitest";

import { readTestResult } from "@quasit/api/internal";

import { testResultReader } from "../../../dist/saved/tested/result.js";
import type { SavedServices } from "../../../src/api/saved/services.js";
import { decisions } from "../../support/durable/decisions.js";
import { apiOn, noRuns, refusalOf } from "../../support/saved/api.js";
import { caseWorkspace, testSourcesOf } from "../../support/saved/case-tests.js";
import { carryingOut, queued, startOf } from "../../support/saved/run-host.js";
import { provenTest } from "../../support/saved/test-starts.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const one = { n: 1 };
const missing = { status: 404, code: "not_found" };
const given = {
  covered: { calls: [["copy", one]], expected: [one] },
  missing: { calls: [["copy", one]], fixtures: [["copy", { n: 2 }, one]] },
} as const;

withPostgres("the result of a test of saved tasks", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("is told with its calls, and a run that is no test as one that never was", async () => {
    const workspace = await caseWorkspace(url(), opening, given);
    const { caseOf, draftId, pool, start, taskOf } = workspace;
    const { viaOf } = await apiOn(workspace);
    const sources = await testSourcesOf(workspace);
    const runs = { ...noRuns, testResult: testResultReader(sources) };
    const planDeletion = (runId: string) =>
      pool.query("UPDATE quasit_run_admission SET deletion_planned_at = 1 WHERE run_id = $1", [runId]);
    const read = async (runId: string, others: Partial<SavedServices> = {}) =>
      readTestResult(runId, { via: await viaOf({ runs, ...others }) });
    const covered = await start("covered");
    const missed = await start("missing");
    const input = await provenTest(
      { ...workspace, proven: scope => workspace.proven(scope, draftId) },
      { root: taskOf("single"), given: { input: {}, answers: [] } },
    );
    const exploratory = await queued(workspace, input);
    const live = await queued(workspace, startOf(workspace, "single"));
    expect(await read(covered)).toEqual({ state: "pending" });
    const { output } = await carryingOut(workspace);
    await Promise.all([covered, missed, exploratory, live].map(output));

    const call = { path: "0/0", name: "copy", mode: "ran", missed: false };
    const judged = { state: "judged", snapshotId: draftId };
    expect(await read(covered)).toEqual({ ...judged, ...caseOf("covered"), verdict: "passed", calls: [call] });
    expect(await read(missed)).toEqual({
      ...{ ...judged, ...caseOf("missing"), verdict: "incomplete", reason: "missed_answer" },
      calls: [{ ...call, missed: true }],
    });
    expect(await read(exploratory)).toEqual({ state: "exploratory" });

    expect(await refusalOf(read(live))).toEqual(missing);
    expect(await refusalOf(read("gone"))).toEqual(missing);
    for (const allowed of [0, 1]) {
      const mayReadRun = vi.fn().mockResolvedValue(false);
      Array.from({ length: allowed }, () => mayReadRun.mockResolvedValueOnce(true));
      expect(await refusalOf(read(covered, { mayReadRun }))).toEqual(missing);
      expect(mayReadRun).toHaveBeenCalledTimes(allowed + 1);
    }
    await pool.query("UPDATE quasit_run_admission SET digest = repeat('0', 64) WHERE run_id = $1", [missed]);
    expect(await refusalOf(read(missed))).toEqual({ status: 500, code: "internal", reason: "damaged_run" });
    await planDeletion(missed);
    expect(await refusalOf(read(missed))).toEqual(missing);
    const readTrace: typeof sources.readTrace = async (run, ...rest) => {
      const answer = await sources.readTrace(run, ...rest);
      await planDeletion(run.id);
      return answer;
    };
    const marking = { ...noRuns, testResult: testResultReader({ ...sources, readTrace }) };
    expect(await refusalOf(read(covered, { runs: marking }))).toEqual(missing);
  });
});
