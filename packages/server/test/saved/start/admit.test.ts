import { randomUUID } from "node:crypto";

import { expect, it, vi } from "vitest";

import { maxUnfinished } from "../../../dist/durable/admission/capacity.js";
import { openSavedRun } from "../../../dist/durable/frames/saved-run/argument.js";
import { admitStart } from "../../../dist/saved/start/admit.js";
import { prepareStart } from "../../../dist/saved/start/prepare.js";
import type { Notice } from "../../../src/runs/notices/notice.js";
import type { PreparedStart, Start } from "../../../src/saved/start/start.js";
import type { LeaseAcquisition } from "../../../src/store/leases/acquisition.js";
import { builtRing } from "../../support/durable/built-ring.js";
import { decisions } from "../../support/durable/decisions.js";
import { principal as actor } from "../../support/durable/saves.js";
import { epoch, startingWorkspace, type StartingWorkspace } from "../../support/saved/starting.js";
import { provenTest } from "../../support/saved/test-starts.js";
import { withPostgres } from "../../support/store/database.js";

const at = Date.UTC(2026, 0, 2, 8);
const notice: Notice = { event: "run failed", task: "greet", runId: "r0", code: "timeout" };
const items = [{ unread: 1 }];
const claim = { key: "k", id: "c", expiresAt: 5 };
/** As the store of leases answers what it was asked to claim. */
const claims: readonly LeaseAcquisition[] = [{ ...claim, position: 2 }];

/** What changes, what changes it back, and what a preparation answers in between. */
function changes({ automationId, mailId }: StartingWorkspace) {
  const guard = (set: string) => `UPDATE quasit_workflow_guard SET ${set} WHERE workflow_id = '${automationId}'`;
  const count = (kind: string, set: string) =>
    `UPDATE quasit_authority SET ${set} WHERE kind = '${kind}' AND subject_id LIKE '%${mailId}%'`;
  const named = (from: string, to: string) => `UPDATE quasit_secrets SET name = '${to}' WHERE name = '${from}'`;
  const live = (order: string) =>
    `UPDATE quasit_workspace SET live_activation = (SELECT id FROM quasit_activation ORDER BY seq ${order} LIMIT 1)`;
  const more = "generation = generation + 1";
  const less = "generation = generation - 1";
  const revoked = (isRevoked: boolean) => `revoked = ${String(isRevoked)}`;
  return {
    "another activation": [live("ASC"), live("DESC"), "unknown_automation"],
    "another action": [
      guard("action_generation = action_generation + 1"),
      guard("action_generation = action_generation - 1"),
      "ready",
    ],
    "a removed automation": [guard("retired = true"), guard("retired = false"), "unknown_automation"],
    "another connection": [count("connection", more), count("connection", less), "ready"],
    "a revoked connection": [count("connection", revoked(true)), count("connection", revoked(false)), "no_authority"],
    "another grant": [count("grant", more), count("grant", less), "ready"],
    "a revoked grant": [count("grant", revoked(true)), count("grant", revoked(false)), "no_authority"],
    "a grant that is gone": [
      count("grant", "subject_id = subject_id || '!'"),
      count("grant", "subject_id = rtrim(subject_id, '!')"),
      "no_authority",
    ],
    "a deleted secret": [named("token", "other"), named("other", "token"), "missing_secret"],
  } as const;
}

withPostgres("the admission of a prepared run", (url, databaseName) => {
  const opening = decisions(url, databaseName);
  const workspaceOf = () => startingWorkspace(url(), opening);

  it("is refused once anything that it was prepared for has changed", async () => {
    const workspace = await workspaceOf();
    const { pool, automationId, requesting, prepared, admit, setAutomation } = workspace;
    await setAutomation({ overlap: true });
    const start = { kind: "schedule", automationId, at } as const;
    const rows = Object.entries(changes(workspace));
    for (const [name, [change, back, answer]] of rows) {
      const run = await prepared(start);
      expect((await pool.query(change)).rowCount, name).toBe(1);
      const { state } = await admit(run);
      const anew = await prepareStart(requesting, randomUUID(), start);
      await pool.query(back);
      // The same run, so that nothing but the change was in its way.
      const after = await admit(run).catch(() => ({ state: "rejected" }));
      const answered = anew.state === "refused" ? anew.refusals[0]?.code : anew.state;
      expect([state, answered, after.state], name).toEqual(["changed", answer, "admitted"]);
    }
    expect(await workspace.runs()).toHaveLength(rows.length);
  });

  it("is refused while anything that it uses is being replaced", async () => {
    const { requesting, automationId, mailId, prepared } = await workspaceOf();
    const run = await prepared({ kind: "schedule", automationId, at });
    const release = vi.fn();
    const closing = (closed: string) => ({
      ...requesting,
      gates: {
        ...requesting.gates,
        prepare: (gates: readonly string[]) => (gates.includes(closed) ? undefined : { release }),
      },
    });
    const admitted = (closed: string) =>
      requesting.transact(transaction => admitStart(transaction, closing(closed), run));
    for (const closed of ["server", `automation ${automationId}`, `connection ${mailId}`]) {
      expect(await admitted(closed), closed).toEqual({ state: "closed" });
    }
    expect(release).not.toHaveBeenCalled();
    expect(await admitted("connection of another")).toEqual({ state: "admitted" });
    expect(release).toHaveBeenCalledOnce();
  });

  it("is refused to a test whose check has expired or was made with something else", async () => {
    const workspace = await workspaceOf();
    const { admit, checked, prepared, requesting } = workspace;
    const start = await provenTest(workspace);
    const run = await prepared(start);
    const { test } = run;
    const expired = { ...run, test: test && { ...test, evidence: { ...test.evidence, expiresAt: 1 } } };
    expect(await admit(expired)).toEqual({ state: "changed" });
    checked.present.generations.policy = "2";
    expect(await admit(run)).toEqual({ state: "changed" });
    expect(await prepareStart(requesting, randomUUID(), start)).toMatchObject({
      refusals: [{ code: "outdated_check", kind: "check", id: start.validationId }],
    });
    checked.present.generations.policy = "1";
    expect(await admit(run)).toEqual({ state: "admitted" });
  });

  it("queues each run with what it was started for, and nothing of that in the clear", async () => {
    const workspace = await workspaceOf();
    const { admit, prepared, runs, setAutomation, taskOf, automationId, pool } = workspace;
    const labels = { task: "greet", taskId: taskOf("greet"), workflowId: automationId, workflowName: "daily" };
    const scheduled = { queue: "runs", automationId, phase: null, actor: null };
    const started = { kind: "request" };
    const daily = { tone: "kind" };
    const rows: readonly (readonly [Start, object, object])[] = [
      [
        { kind: "task", taskId: taskOf("greet"), input: daily, actor },
        {
          queue: "runs",
          automationId: null,
          phase: null,
          actor,
          attributes: { task: "greet", taskId: taskOf("greet"), origin: "request" },
        },
        { workflow: null, start: started, input: daily },
      ],
      [
        { kind: "schedule", automationId, at },
        { ...scheduled, attributes: { ...labels, origin: "trigger" } },
        {
          ...{ workflow: automationId, start: { kind: "schedule", at } },
          input: { ...daily, items: [{ scheduledAt: "2026-01-02T08:00:00.000Z" }] },
        },
      ],
      [
        { kind: "automation", automationId, actor },
        { ...scheduled, phase: "queued", actor, attributes: { ...labels, origin: "request" } },
        { workflow: automationId, start: started, input: { ...daily, items: [expect.anything()] } },
      ],
      [
        { kind: "failure", taskId: taskOf("told"), notice },
        { ...scheduled, automationId: null, attributes: { task: "told", taskId: taskOf("told"), origin: "failure" } },
        { workflow: null, start: { kind: "failure" }, input: notice },
      ],
      [
        await provenTest(workspace),
        {
          ...{ queue: "test-runs", automationId: null, phase: null, actor },
          attributes: { task: "timed", taskId: taskOf("timed"), origin: "request", test: true },
        },
        { workflow: null, start: { kind: "test" }, input: null, test: { answers: null, modelGrants: [] } },
      ],
    ];
    const polled = { ...scheduled, attributes: { ...labels, origin: "trigger" } };
    const batch = { workflow: automationId, start: { kind: "poll", claims: [claim] }, input: { ...daily, items } };
    const poll = { kind: "poll", automationId, items, claims } as const;
    const polls = [
      [{ ...poll, origin: "trigger" }, polled, batch],
      [{ ...poll, origin: "request" }, { ...polled, attributes: { ...labels, origin: "request" } }, batch],
    ] as const;

    const before = Date.now();
    const opened: unknown[] = [];
    const admitEach = async (starts: readonly Start[]) => {
      for (const start of starts) {
        const run = await prepared(start);
        expect(await admit(run), start.kind).toEqual({ state: "admitted" });
        opened.push(await openSavedRun(run.admission.id, run.sealed, builtRing));
      }
    };
    await admitEach(rows.map(([start]) => start));
    await setAutomation({
      producer: { kind: "poll", taskId: taskOf("letters"), everyMs: 60_000 },
    });
    await admitEach(polls.map(([start]) => start));
    const all = [...rows, ...polls];
    expect(await runs()).toMatchObject(all.map(([, row]) => ({ ...row, epoch, status: "ENQUEUED" })));
    expect(opened).toMatchObject(all.map(([, , body]) => body));
    expect(JSON.stringify([opened, (await runs()).map(({ attributes }) => attributes)])).not.toContain(actor);
    const { rows: times } = await pool.query("SELECT admitted_at AS at FROM quasit_run_admission");
    expect((times as { at: number }[]).every(one => one.at >= before - 1000)).toBe(true);
  });

  it("is refused to who asks for an automation that is occupied, by whether its runs may overlap", async () => {
    const { admit, pool, prepared, runs, setAutomation, automationId } = await workspaceOf();
    const start: Start = { kind: "automation", automationId, actor };
    const second = async (phase: string) => {
      await pool.query("DELETE FROM quasit_workflow_occupancy");
      const first = await prepared(start);
      expect(await admit(first)).toEqual({ state: "admitted" });
      await pool.query("UPDATE quasit_workflow_occupancy SET phase = $1", [phase]);
      return (await admit(await prepared(start))).state;
    };
    expect([await second("queued"), await second("running")]).toEqual(["busy", "busy"]);
    expect(await runs()).toHaveLength(2);
    await setAutomation({ overlap: true });
    expect([await second("queued"), await second("running")]).toEqual(["busy", "admitted"]);
  });

  it("starts a disabled automation for who asks for it, and by no schedule", async () => {
    const { admit, prepared, requesting, setAutomation, automationId } = await workspaceOf();
    await setAutomation({ enabled: false });
    expect(await prepareStart(requesting, randomUUID(), { kind: "schedule", automationId, at })).toMatchObject({
      refusals: [{ code: "disabled", kind: "automation", id: automationId }],
    });
    expect(await admit(await prepared({ kind: "automation", automationId, actor }))).toEqual({ state: "admitted" });
  });

  it("keeps who asks from queueing without end, each queue and epoch by itself", async () => {
    const workspace = await workspaceOf();
    const { admit, pool, prepared, taskOf, automationId } = workspace;
    const queue = (name: string, { most, version = epoch, status = "ENQUEUED" }: Queued) =>
      pool.query(
        `INSERT INTO dbos.workflow_status (workflow_uuid, name, application_name, queue_name, application_version, status)
         SELECT gen_random_uuid()::text, 'run', 'quasit', $1, $2, $3 FROM generate_series(1, $4)`,
        [name, version, status, most],
      );
    await pool.query("DELETE FROM dbos.workflow_status");
    const { live, test } = maxUnfinished;
    const runs: Readonly<Record<string, PreparedStart>> = {
      task: await prepared({ kind: "task", taskId: taskOf("greet"), input: {}, actor }),
      automation: await prepared({ kind: "automation", automationId, actor }),
      test: await prepared(await provenTest(workspace)),
      schedule: await prepared({ kind: "schedule", automationId, at }),
      failure: await prepared({ kind: "failure", taskId: taskOf("told"), notice }),
    };
    const states = async (...kinds: readonly string[]) => {
      const answers = [];
      for (const kind of kinds) {
        const run = runs[kind];
        answers.push(run && (await admit(run)).state);
      }
      return answers;
    };
    await queue("runs", { most: live, version: "engine-before" });
    await queue("runs", { most: live, status: "SUCCESS" });
    await queue("runs", { most: live - 1 });
    await queue("test-runs", { most: test });
    expect(await states("test", "task")).toEqual(["full", "admitted"]);
    await pool.query("DELETE FROM dbos.workflow_status WHERE queue_name = 'test-runs'");
    expect(await states("automation", "test", "schedule", "failure")).toEqual([
      "full",
      "admitted",
      "admitted",
      "admitted",
    ]);
  });
});

interface Queued {
  readonly most: number;
  readonly version?: string;
  readonly status?: string;
}
