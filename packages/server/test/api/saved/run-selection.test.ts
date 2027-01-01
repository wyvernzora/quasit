import { expect, it, vi } from "vitest";

import { readSavedRun } from "@quasit/api/internal";

import { postgresInterruptionStore } from "../../../dist/store/interruptions/store.js";
import { decisions } from "../../support/durable/decisions.js";
import { completed } from "../../support/durable/saves.js";
import { treesOf } from "../../support/durable/tree-reading.js";
import { apiOfStarts, noRuns } from "../../support/saved/api.js";
import { queued, startOf } from "../../support/saved/run-host.js";
import { savedRunReader } from "../../support/saved/run-reading.js";
import { provenTest } from "../../support/saved/test-starts.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

withPostgres("what a run of saved tasks was made from", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** An installation that starts runs, whose tasks have other names and versions since these two were queued. */
  async function changedSince() {
    const workspace = await apiOfStarts(url(), opening);
    const { cases, pool, publish, save, taskOf, versions, viaOf } = workspace;
    const liveId = async () =>
      (await pool.query("SELECT live_activation AS id FROM quasit_workspace")).rows[0] as object;
    const activation = (await liveId()) as { readonly id: string };
    const live = await queued(workspace, startOf(workspace, "round"));
    const test = await queued(workspace, await provenTest(workspace));
    const seen = (names: readonly string[]) =>
      names.map(name => ({ taskId: taskOf(name), versionId: versions[name] ?? "" }));
    const one = { caseId: cases.one?.caseId ?? "", versionId: cases.one?.versionId ?? "" };
    const edits = [
      { op: "renameTask", taskId: taskOf("echo"), name: "parrot" },
      { op: "editTask", taskId: taskOf("prompted"), source: "Answer otherwise.\n" },
      { op: "editCase", caseId: one.caseId, inputText: "{}" },
    ];
    completed(await save({ versions: [...seen(["echo", "prompted"]), one], edits }));
    await publish();
    const selected = (names: readonly string[]) => seen(names).map((task, at) => ({ ...task, name: names[at] }));
    const reader = await savedRunReader(url(), pool);
    const read = await treesOf(databaseName, undefined, { db: pool, interruptions: postgresInterruptionStore(pool) });
    const via = await viaOf({ runs: { ...noRuns, read, selection: asked => reader.selection(asked) } });
    return { ...workspace, activation, live, one, selected, test, via };
  }

  it("is told with the run as it was admitted, whatever became of its tasks", async () => {
    const { activation, draftId, live, one, selected, taskOf, test, via } = await changedSince();
    expect((await readSavedRun(live, { via })).selection).toEqual({
      ...{ state: "proven", snapshotId: draftId, activationId: activation.id, rootTaskId: taskOf("round") },
      tasks: selected(["round", "echo"]),
    });
    expect((await readSavedRun(test, { via })).selection).toEqual({
      ...{ state: "proven", snapshotId: draftId, rootTaskId: taskOf("timed") },
      ...{ tasks: selected(["timed", "prompted"]), case: one },
    });
  });

  it("is missing with its reason, and the rest of the run told, if what is kept is not what is sealed", async () => {
    const { live, pool, via } = await changedSince();
    const { selection, ...told } = await readSavedRun(live, { via });
    expect(selection.state).toBe("proven");
    const change = async (sql: string) => {
      await pool.query(sql, [live]);
      return readSavedRun(live, { via });
    };
    // The columns beside it say nothing of a name.
    const renamed = `UPDATE quasit_run_admission
      SET selectors = convert_to(replace(convert_from(selectors, 'UTF8'), '"name":"echo"', '"name":"evil"'), 'UTF8')
      WHERE run_id = $1`;
    expect(await change(renamed)).toEqual({ ...told, selection: { state: "unproven", reason: "damaged" } });
    const planned = "UPDATE quasit_run_admission SET deletion_planned_at = 1 WHERE run_id = $1";
    expect(await change(planned)).toEqual({ ...told, selection: { state: "unproven", reason: "deleted" } });
    const gone = "DELETE FROM quasit_run_admission WHERE run_id = $1";
    expect(await change(gone)).toEqual({ ...told, selection: { state: "unproven", reason: "not_admitted" } });
  });
});
