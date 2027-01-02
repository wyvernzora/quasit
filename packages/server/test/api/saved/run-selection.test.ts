import { expect, it, vi } from "vitest";

import { readRunSource, readSavedRun, readSelection, type SavedTask } from "@quasit/api/internal";

import { postgresInterruptionStore } from "../../../dist/store/interruptions/store.js";
import { decisions } from "../../support/durable/decisions.js";
import { completed } from "../../support/durable/saves.js";
import { treesOf } from "../../support/durable/tree-reading.js";
import { apiOfStarts, noRuns, refusalOf, there } from "../../support/saved/api.js";
import { queued, startOf } from "../../support/saved/run-host.js";
import { savedRunReader } from "../../support/saved/run-reading.js";
import { openSelectors } from "../../support/saved/sealed-runs.js";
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
    const asked = { taskIds: ["round", "echo"].map(taskOf), caseIds: [] };
    const written = (await readSelection(asked, { via: workspace.via })).tasks;
    const [round, echo] = ["round", "echo"].map(name => there(written.find(({ taskId }) => taskId === taskOf(name))));
    const edits = [
      { op: "renameTask", taskId: taskOf("echo"), name: "parrot" },
      { op: "editTask", taskId: taskOf("round"), source: there(round).source + "// Since then.\n" },
      { op: "editTask", taskId: taskOf("prompted"), source: "Answer otherwise.\n" },
      { op: "editCase", caseId: one.caseId, inputText: "{}" },
    ];
    completed(await save({ versions: [...seen(["round", "echo", "prompted"]), one], edits }));
    await publish();
    const selected = (names: readonly string[]) => seen(names).map((task, at) => ({ ...task, name: names[at] }));
    const read = await treesOf(databaseName, undefined, { db: pool, interruptions: postgresInterruptionStore(pool) });
    const open = vi.fn(openSelectors);
    const reader = await savedRunReader(url(), pool, { open });
    const { selection, source } = { selection: reader.selection.bind(reader), source: reader.source.bind(reader) };
    const mayReadRun = vi.fn(() => Promise.resolve(true));
    const via = await viaOf({ runs: { ...noRuns, read, selection, source }, mayReadRun });
    const before = { round: there(round), echo: there(echo) } satisfies Record<string, SavedTask>;
    return { ...workspace, activation, before, live, one, selected, test, open, mayReadRun, via };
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

  it("has the tasks that the run reaches as they were written when it was admitted", async () => {
    const { before, live, via } = await changedSince();
    for (const task of Object.values(before)) {
      expect(await readRunSource(live, task.taskId, { via })).toEqual(task);
    }
  });

  it("is not there to read of a task or a run that the caller is not to know of", async () => {
    const { before, live, mayReadRun, open, pool, taskOf, via } = await changedSince();
    const { taskId } = before.echo;
    const missing = { status: 404, code: "not_found" };
    const asked = (run: string, task: string) => refusalOf(readRunSource(run, task, { via }));
    expect(await asked(live, taskOf("greet"))).toEqual(missing);
    expect(await asked("another", taskId)).toEqual(missing);
    mayReadRun.mockResolvedValueOnce(false);
    expect(await asked(live, taskId)).toEqual(missing);
    expect(open).not.toHaveBeenCalled();
    mayReadRun.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await asked(live, taskId)).toEqual(missing);
    expect(open).toHaveBeenCalledTimes(1);
    await pool.query("UPDATE quasit_run_admission SET deletion_planned_at = 1 WHERE run_id = $1", [live]);
    expect(await asked(live, taskId)).toEqual(missing);
  });
});
