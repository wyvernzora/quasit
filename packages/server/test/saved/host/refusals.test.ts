import { expect, it, vi } from "vitest";

import type { Queryable } from "../../../dist/store/queryable.js";
import { decisions } from "../../support/durable/decisions.js";
import { startOfAutomation } from "../../support/saved/occupying.js";
import { carryingOut, input, queued, runningWorkspace, startOf } from "../../support/saved/run-host.js";
import { clockId } from "../../support/saved/starting.js";
import { provenTest } from "../../support/saved/test-starts.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const admission = "quasit_run_admission";

interface Row {
  /** Which task is the root, or nothing for a start of the automation. */
  readonly task?: string;
  /** What is done to what is stored once the run is queued, whose ID is the first value. */
  readonly sql?: string;
  readonly code: string;
  readonly damage: string;
}

const rows: Readonly<Record<string, Row>> = {
  "no admission": { sql: `DELETE FROM ${admission} WHERE run_id = $1`, code: "run_damaged", damage: "not_admitted" },
  "the admission of another argument": {
    sql: `UPDATE ${admission} SET digest = repeat('0', 64) WHERE run_id = $1`,
    ...{ code: "run_damaged", damage: "digest_mismatch" },
  },
  "the admission of an automation's action": {
    sql: `UPDATE ${admission} SET workflow_id = (SELECT max(workflow_id) FROM quasit_workflow_guard) WHERE run_id = $1`,
    ...{ code: "run_damaged", damage: "automation_mismatch" },
  },
  "an admission that is to go": {
    sql: `UPDATE ${admission} SET deletion_planned_at = 1 WHERE run_id = $1`,
    ...{ code: "run_damaged", damage: "deletion_planned" },
  },
  "a damaged product": {
    task: "told",
    sql: `UPDATE quasit_task_outcome SET product = '' WHERE version_id =
      (SELECT convert_from(selectors, 'UTF8')::json #>> '{tasks,0,version}' FROM ${admission} WHERE run_id = $1)`,
    ...{ code: "run_damaged", damage: "damaged_record" },
  },
  "a tool that this server does not have": { task: "ticking", code: "run_unsupported", damage: "other_tool" },
  "no place in its automation": {
    task: "",
    sql: "DELETE FROM quasit_workflow_occupancy WHERE execution_id = $1",
    ...{ code: "run_damaged", damage: "no_place" },
  },
};

withPostgres("a run of saved tasks that cannot be carried out", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("ends alone, with a code and a line in the log", async () => {
    const workspace = await runningWorkspace(url(), opening);
    const { installing, pool, requesting, server, automationId } = workspace;
    await installing({ op: "switchAutomation", automationId, enabled: true });
    const ids = new Map<string, string>();
    for (const [what, row] of Object.entries(rows)) {
      const { task = "single" } = row;
      const runId = await queued(workspace, task ? startOf(workspace, task) : startOfAutomation(workspace));
      ids.set(what, runId);
      await (row.sql && pool.query(row.sql, [runId]));
    }
    const beside = await queued(workspace, startOf(workspace));
    const tools = requesting.tools.filter(({ id }) => id !== clockId);
    const { log, output, runs } = await carryingOut(workspace, { tools });
    for (const [what, { code }] of Object.entries(rows)) {
      await expect(runs.result(ids.get(what) ?? ""), what).rejects.toMatchObject({ message: code });
    }
    await expect(output(beside)).resolves.toMatchObject({ child: input });
    const lineOf = ([what, { code, damage }]: [string, Row]): unknown =>
      expect.objectContaining({ level: "error", msg: "run not evaluated", runId: ids.get(what), code, damage });
    expect(log).toHaveLength(ids.size);
    expect(log).toEqual(expect.arrayContaining(Object.entries(rows).map(lineOf)));
    expect(server.calls).toHaveLength(1);
  });

  it("has a line in the log if its case cannot be read", async () => {
    const workspace = await runningWorkspace(url(), opening);
    const { caseOf, pool, taskOf } = workspace;
    const given = { caseId: caseOf("sending").caseId };
    const runId = await queued(workspace, await provenTest(workspace, { root: taskOf("errand"), given }));
    const denied = Object.assign(new Error("permission denied"), { code: "42501" });
    const query: Queryable["query"] = (text, values) =>
      text.includes("FROM quasit_case_version") ? Promise.reject(denied) : pool.query(text, values);
    const { log, runs } = await carryingOut(workspace, { db: { query } });
    await expect(runs.result(runId)).rejects.toThrow();
    expect(log).toEqual([expect.objectContaining({ level: "error", msg: "run not evaluated", runId })]);
  });
});
