import { randomUUID } from "node:crypto";

import { expect, it, vi } from "vitest";

import { sealedInputReader } from "../../../dist/durable/history/input.js";
import { decisions } from "../../support/durable/decisions.js";
import { holdLock } from "../../support/durable/lock.js";
import { admittingWorkspace } from "../../support/saved/admitted-runs.js";
import { openSelectors } from "../../support/saved/sealed-runs.js";
import { withPostgres } from "../../support/store/database.js";

// A process that loads the real formats can take seconds to start on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const allowing = () => Promise.resolve(true);

withPostgres("a read of what a saved run was made from", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("asks for no payload of a run that the caller may not see or that is not there", async () => {
    const workspace = await admittingWorkspace(url(), opening);
    const { id } = await workspace.admit(await workspace.testSelectors());
    const hidden = { runId: id, taskId: workspace.root, mayRead: () => Promise.resolve(false) };
    expect(await workspace.reader().source(hidden)).toEqual({ state: "refused" });
    expect(await workspace.source(randomUUID())).toEqual({ state: "refused" });
    expect(workspace.listWorkflows).not.toHaveBeenCalled();
    expect(workspace.statements).toEqual([]);
    expect(await workspace.source(id)).toMatchObject({ state: "proven" });
    expect(workspace.listWorkflows).toHaveBeenCalledTimes(1);
    expect(workspace.listWorkflows.mock.calls[0]?.[0]).toMatchObject({
      workflowIDs: [id],
      applicationVersion: "engine-retained",
      loadInput: true,
      loadOutput: false,
    });
    await workspace.pool.query("UPDATE quasit_run_admission SET selectors = '' WHERE run_id = $1", [id]);
    expect(await workspace.source(id)).toEqual({ state: "unavailable" });
    expect(await workspace.reader().source(hidden)).toEqual({ state: "refused" });
  });

  it("is unavailable while the database keeps its query, which alone has a place until its own limit", async () => {
    const workspace = await admittingWorkspace(url(), opening);
    const { id } = await workspace.admit(await workspace.testSelectors());
    const { listWorkflows, root } = workspace;
    const settled = vi.fn();
    const watched = (...given: Parameters<typeof listWorkflows>) => {
      const query = listWorkflows(...given);
      query.then(settled, settled);
      return query;
    };
    const reader = workspace.reader({
      limits: { maxConcurrent: 1, timeoutMs: 200 },
      sealedInput: sealedInputReader({ listWorkflows: watched }, { maxConcurrent: 4, timeoutMs: 20_000 }),
    });
    const asked = { runId: id, taskId: root, mayRead: allowing };
    const unlock = await holdLock(databaseName, "BEGIN; LOCK TABLE dbos.workflow_status");
    try {
      expect(await reader.source(asked)).toEqual({ state: "unavailable" });
      expect(await reader.source(asked)).toEqual({ state: "unavailable" });
      expect(listWorkflows).toHaveBeenCalledTimes(1);
      expect(settled).not.toHaveBeenCalled();
      // The lock is still held, so what ends the query is its limit, and nothing repeats it.
      await vi.waitFor(() => {
        expect(settled).toHaveBeenCalledTimes(1);
      }, 15_000);
      expect(listWorkflows).toHaveBeenCalledTimes(1);
    } finally {
      await unlock();
    }
    await vi.waitFor(async () => {
      expect(await reader.source(asked)).toMatchObject({ state: "proven" });
    }, 15_000);
  });

  it("tells a run that is being deleted from one that has lost its rows", async () => {
    const workspace = await admittingWorkspace(url(), opening);
    const { pool } = workspace;
    const selectors = await workspace.testSelectors();
    const removed = async () => {
      const { id } = await workspace.admit(selectors);
      await pool.query("DELETE FROM dbos.workflow_status WHERE workflow_uuid = $1", [id]);
      return id;
    };
    const lost = await removed();
    expect(await workspace.source(lost)).toEqual({ state: "damaged", damage: "missing_status" });
    workspace.listWorkflows.mockClear();
    await pool.query("UPDATE quasit_run_admission SET deletion_planned_at = 1 WHERE run_id = $1", [lost]);
    expect(await workspace.source(lost)).toEqual({ state: "deleted" });
    expect(workspace.listWorkflows).not.toHaveBeenCalled();
  });

  it("is looked at again before the answer, by who may see it and by whether it goes", async () => {
    const workspace = await admittingWorkspace(url(), opening);
    const { pool, root } = workspace;
    const selectors = await workspace.testSelectors();
    let mayRead = true;
    /** Ask for a run of which this happens once its argument is read. */
    const during = async (happens: (id: string) => unknown) => {
      const { id } = await workspace.admit(selectors);
      const reader = workspace.reader({
        open: async (...given) => {
          await happens(id);
          return openSelectors(...given);
        },
      });
      return reader.source({ runId: id, taskId: root, mayRead: () => Promise.resolve(mayRead) });
    };
    const planned = (id: string) =>
      pool.query("UPDATE quasit_run_admission SET deletion_planned_at = 1 WHERE run_id = $1", [id]);
    expect(await during(planned)).toEqual({ state: "deleted" });
    const gone = (id: string) => pool.query("DELETE FROM quasit_run_admission WHERE run_id = $1", [id]);
    expect(await during(gone)).toEqual({ state: "deleted" });
    expect(await during(() => (mayRead = false))).toEqual({ state: "refused" });
  });

  it("says nothing of a run when something fails that is not of it", async () => {
    const workspace = await admittingWorkspace(url(), opening);
    const { id } = await workspace.admit(await workspace.testSelectors());
    const asked = { runId: id, taskId: workspace.root, mayRead: allowing };
    const down = () => Promise.reject(new Error("a private text"));
    const sent: string[] = [];
    const firstSizes = "SELECT id AS version, octet_length(authored) AS bytes FROM quasit_task_version";
    const query = (text: string, values?: unknown[]) => {
      sent.push(text);
      return text.startsWith(firstSizes) ? down() : workspace.db.query(text, values);
    };
    expect(await workspace.reader({ db: { query } }).source(asked)).toEqual({ state: "unavailable" });
    // Nothing else was asked that could outlast the place of the read.
    expect(sent.at(-1)).toContain(firstSizes);
    for (const broken of [{ admissionOf: down }, { open: down }, { db: { query: down } }]) {
      expect(await workspace.reader(broken).source(asked)).toEqual({ state: "unavailable" });
    }
    // It does not tell whether there is such a run either.
    for (const runId of [id, "unknown"]) {
      expect(await workspace.reader().source({ ...asked, runId, mayRead: down })).toEqual({ state: "unavailable" });
    }
  });
});
