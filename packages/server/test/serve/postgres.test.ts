import { stat } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { asAdmin, withPostgres } from "../../../store-postgres/test/database.js";
import { serverWorkspace, withServer } from "../support/server-workspace.js";
import { named, settingsFile, settingsOf, workflow, workspaceSettings } from "../support/trigger-workspace.js";

import { serveProcess } from "./process.js";

const object = "{ type: object }";
const items = "{ type: object, properties: { items: { type: array } }, required: [items] }";
const typescript = (input: string, output: string, extra = "") =>
  `description: Test task\ndriver: typescript\ninput: ${input}\noutput: ${output}\n${extra}`;

/** A source that always returns one item, a workflow it triggers every second that never finishes, and a failure task. */
const files = withServer(
  {
    "tasks/claim/task.yaml": typescript(object, items),
    "tasks/claim/task.ts": "export default () => ({ items: [1] });\n",
    "tasks/flow/task.yaml": typescript(items, object),
    "tasks/flow/task.ts": "export default () => new Promise(() => undefined);\n",
    "tasks/notify/task.yaml": typescript(object, object),
    "tasks/notify/task.ts": "export default () => ({});\n",
    [settingsFile]: settingsOf([workflow("flow#claim", "flow", { source: "claim", every: 1 })]),
  },
  { onFailure: "notify" },
);

/** A workspace of `files` whose settings are stored in the database as the first document. */
async function databaseWorkspace(url: string) {
  const workspace = await serverWorkspace(files);
  await workspaceSettings(workspace, url);
  return workspace;
}

/** The run as the database holds it. */
async function stored(database: string, runId: unknown) {
  const sql = "SELECT outcome, interrupted FROM quasit_runs WHERE run_id = $1";
  return (await asAdmin(sql, database, [runId])).rows[0] as { outcome: string | null; interrupted: boolean };
}

/** Every run of the failure task about an interrupted run, with its input. */
async function reports(database: string) {
  const sql = `SELECT r.run_id, e.event FROM quasit_runs r JOIN quasit_run_events e USING (run_id)
    WHERE r.task = 'notify' AND e.seq = 1`;
  const { rows } = await asAdmin(sql, database);
  return (rows as { run_id: string; event: string }[])
    .map(row => ({
      notificationRunId: row.run_id,
      input: (JSON.parse(row.event) as { input: { value: { event: string } } }).input.value,
    }))
    .filter(report => report.input.event === "run interrupted");
}

/** The input of every run of the failure task about an interrupted run. */
async function interruptions(database: string) {
  return (await reports(database)).map(report => report.input);
}

withPostgres("quasit serve killed on a database", (url, database) => {
  it("leaves a run that the next server marks interrupted and reports once", async () => {
    const workspace = await databaseWorkspace(url());
    const env = { DATABASE_URL: url() };
    const first = serveProcess(workspace, env);
    const [ready, { runId }] = await Promise.all([first.next("ready"), first.next("run started")]);
    expect(ready).toMatchObject({ history: "postgres" });
    first.child.kill("SIGKILL");
    await first.exit();
    expect(first.child.signalCode).toBe("SIGKILL");
    expect(await stored(database, runId)).toEqual({ outcome: null, interrupted: false });

    const second = serveProcess(workspace, env);
    const [, sent] = await Promise.all([second.next("ready"), second.next("notification sent")]);
    expect(sent).toEqual({
      level: "info",
      msg: "notification sent",
      event: "run interrupted",
      ...named("flow#claim"),
      runId,
      notificationRunId: (await reports(database))[0]?.notificationRunId,
    });
    expect(await stored(database, runId)).toEqual({ outcome: null, interrupted: true });
    second.child.kill("SIGTERM");
    expect(await second.exit()).toBe(0);
    expect(await interruptions(database)).toStrictEqual([
      { event: "run interrupted", task: "flow", ...named("flow#claim"), runId },
    ]);
    // The report names the interrupted run in its own row, beside its input.
    const [report] = await reports(database);
    const sql = "SELECT origin, failed_run FROM quasit_runs WHERE run_id = $1";
    const row = (await asAdmin(sql, database, [report?.notificationRunId])).rows[0] as unknown;
    expect(row).toEqual({ origin: "failure", failed_run: runId });

    const third = serveProcess(workspace, env);
    await third.next("ready");
    third.child.kill("SIGTERM");
    expect(await third.exit()).toBe(0);
    expect(third.lines.filter(line => line.event === "run interrupted")).toEqual([]);
    expect(await interruptions(database)).toHaveLength(1);
    // History went to the database, so nothing was written under the workspace.
    await expect(stat(join(workspace, "history"))).rejects.toMatchObject({ code: "ENOENT" });
  }, 30000);
});

withPostgres("a second quasit serve on a database", (url, database) => {
  it("fails start-up with the lock message, quotes no secret and leaves the first serving", async () => {
    const workspace = await databaseWorkspace(url());
    const env = { DATABASE_URL: url() };
    const first = serveProcess(workspace, env);
    const { runId } = await first.next("run started");
    const second = serveProcess(workspace, env);
    expect(await second.exit(10000)).toBe(1);
    expect(second.lines).toEqual([
      { level: "error", msg: "start-up failed", workspace, error: "Another server is using the database" },
    ]);
    expect(second.output.stderr).toBe("");
    // The user name is left out: the test server's is "postgres", which the ready line names as the history store.
    const { password } = new URL(url());
    for (const secret of [password, database]) {
      expect(second.output.stdout + first.output.stdout + first.output.stderr).not.toContain(secret);
    }
    // The first still ticks and keeps its run.
    await first.next("tick skipped");
    expect(await stored(database, runId)).toEqual({ outcome: null, interrupted: false });
    first.child.kill("SIGTERM");
    expect(await first.exit()).toBe(0);
    expect(first.lines.filter(line => line.msg === "database lost")).toEqual([]);
    expect(await stored(database, runId)).toEqual({ outcome: "cancelled", interrupted: false });
  }, 30000);
});

withPostgres("quasit serve losing its database lock", (url, database) => {
  it("logs the loss, cancels its run and exits non-zero", async () => {
    const workspace = await databaseWorkspace(url());
    const first = serveProcess(workspace, { DATABASE_URL: url() });
    const { runId } = await first.next("run started");
    const lost = first.next("database lost");
    const finished = first.next("run finished");
    const holder = `SELECT pg_terminate_backend(pid) AS ended FROM pg_locks WHERE locktype = 'advisory' AND granted
      AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
    expect((await asAdmin(holder, database)).rows).toEqual([{ ended: true }]);
    expect(await lost).toEqual({ level: "error", msg: "database lost" });
    expect(await finished).toMatchObject({ runId, outcome: "cancelled" });
    expect(await first.exit()).toBe(1);
    expect(first.lines.at(-1)).toEqual({ level: "info", msg: "stopped" });
    expect(first.output.stderr).toBe("");
    // The pool outlived the lock connection, so the run still recorded its outcome.
    expect(await stored(database, runId)).toEqual({ outcome: "cancelled", interrupted: false });
  }, 30000);
});
