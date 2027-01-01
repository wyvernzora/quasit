import { randomUUID } from "node:crypto";

import { expect, it, vi } from "vitest";

import { activateReview, examineReview, openReview, readWorkspace } from "@quasit/api/internal";

import { caseResultsFrom } from "../../../dist/saved/tested/case-results.js";
import { decisions } from "../../support/durable/decisions.js";
import { completed, createTask } from "../../support/durable/saves.js";
import { apiOn } from "../../support/saved/api.js";
import { caseWorkspace, testSourcesOf } from "../../support/saved/case-tests.js";
import { carryingOut } from "../../support/saved/run-host.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 90_000 });

const one = { n: 1 };
const given = { replayed: { calls: [["copy", one]], expected: [one] } } as const;

withPostgres("the result of a case that a review asks for", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** An installation with its runs, and what a review of a snapshot is told of the case. */
  async function reviewed() {
    const workspace = await caseWorkspace(url(), opening, given);
    const { caseId, versionId } = workspace.caseOf("replayed");
    const caseResults = caseResultsFrom(await testSourcesOf(workspace, { maxConcurrent: 1 }));
    const resultIn = async (snapshotId = workspace.draftId) => {
      const [result, ...others] = await caseResults({ reviewId: "any", snapshotId, caseIds: [caseId] });
      expect(others).toEqual([]);
      return result && [result.outcome, result.resultId];
    };
    return { workspace, caseId, versionId, caseResults, resultIn };
  }

  it("is that of the last exact replay, also if an earlier one passed", async () => {
    const { workspace, resultIn } = await reviewed();
    const { pool, start, targets } = workspace;
    expect(await resultIn()).toBeUndefined();
    const first = await carryingOut(workspace);
    const passed = await start("replayed");
    await first.output(passed);
    // There is one place to read a run, for which each of them waits.
    const examinations = Array.from({ length: 8 }, () => resultIn());
    expect(await Promise.all(examinations)).toEqual(examinations.map(() => ["passed", passed]));
    // It could have done more than the case answers, so it was no replay.
    await first.output(await start("replayed", { live: [targets.send] }));
    expect(await resultIn()).toEqual(["passed", passed]);
    await first.runs.close(0);

    const last = await start("replayed");
    expect(await resultIn()).toBeUndefined();
    const second = await carryingOut(workspace);
    await second.output(last);
    expect(await resultIn()).toEqual(["passed", last]);
    await pool.query("DELETE FROM dbos.operation_outputs WHERE workflow_uuid = $1 AND function_id > 3", [last]);
    expect(await resultIn()).toEqual(["incomplete", last]);

    await pool.query("UPDATE quasit_run_admission SET admitted_at = 1");
    const [latest = ""] = [passed, last].sort().reverse();
    expect(await resultIn()).toEqual([latest === passed ? "passed" : "incomplete", latest]);
    await pool.query("UPDATE quasit_run_admission SET deletion_planned_at = 1 WHERE run_id = $1", [latest]);
    expect(await resultIn()).toBeUndefined();
  });

  it("is only of a candidate with the same case and the same tasks that the run reached", async () => {
    const { workspace, caseId, versionId, resultIn } = await reviewed();
    const { save, start, taskOf, versionOf } = workspace;
    const { output } = await carryingOut(workspace);
    const runId = await start("replayed");
    await output(runId);
    const draftWith = async (edit: object, versions: readonly object[] = []) =>
      completed(await save({ edits: [edit], versions })).result.draftId;
    expect(await resultIn(await draftWith(createTask("unrelated")))).toEqual(["passed", runId]);
    const edit = { op: "editCase", caseId, expectedOutputText: null };
    const edited = await draftWith(edit, [{ caseId, versionId }]);
    expect(await resultIn(edited)).toBeUndefined();
    const later = await start("replayed", {}, edited);
    await output(later);
    expect(await resultIn(edited)).toEqual(["passed", later]);
    const copy = { taskId: taskOf("copy"), versionId: versionOf("copy") };
    const source = "export default (input: any) => ({ ...input });\n";
    expect(await resultIn(await draftWith({ op: "editTask", taskId: copy.taskId, source }, [copy]))).toBeUndefined();
  });

  it("publishes a candidate that the draft has left behind, in the settings of the review alone", async () => {
    const { workspace, caseId, versionId, caseResults } = await reviewed();
    const { connection, installing, pool, save, start } = workspace;
    const { output } = await carryingOut(workspace);
    await output(await start("replayed"));
    await installing({ ...connection, tools: ["send", "other"] });
    const { services, viaOf } = await apiOn(workspace);
    const via = await viaOf({ reviewing: { ...services.reviewing, caseResults } });
    const requestId = async () => `${(await readWorkspace({ via })).requestWindow}.${randomUUID()}`;
    const opened = await openReview(
      { operation: "publication", requestId: await requestId(), caseIds: [caseId] },
      { via },
    );
    const reviewId = "result" in opened ? opened.result.reviewId : opened.state;
    const missing = { caseId, versionId, outcome: "no_result", resultId: null };
    expect(await examineReview(reviewId, {}, { via })).toMatchObject({
      ...{ state: "unfinished", view: { cases: [missing] } },
    });

    completed(await save({ edits: [createTask("unrelated")] }));
    const resultId = await start("replayed");
    await output(resultId);
    expect(await examineReview(reviewId, {}, { via })).toMatchObject({
      ...{ state: "finished", view: { cases: [{ ...missing, outcome: "passed", resultId }] } },
    });
    await pool.query("DELETE FROM dbos.workflow_status WHERE workflow_uuid = $1", [resultId]);
    const publication = { operation: "publication", requestId: await requestId(), reviewId, message: "" } as const;
    expect(await activateReview(publication, { via })).toMatchObject({ state: "completed" });
    const { rows } = await pool.query("SELECT basis FROM quasit_review WHERE id = $1", [reviewId]);
    const [{ basis }] = rows as [{ basis: Buffer }];
    expect(JSON.parse(basis.toString())).toMatchObject({ basis: { cases: [{ caseId, versionId, resultId }] } });
  });
});
