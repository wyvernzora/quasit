import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import type { CheckReport, CheckResult } from "../../../../src/saved/check/result.js";
import type { CheckSubject } from "../../../../src/saved/check/subject.js";
import type { Digest } from "../../../../src/saved/identity/ids.js";
import { readEvidence } from "../../../../src/store/saved/validation/evidence.js";
import { decisions } from "../../../support/durable/decisions.js";
import { completed, createTask, createTasks } from "../../../support/durable/saves.js";
import { selectionOf } from "../../../support/saved/checking.js";
import {
  checkedAs,
  checker,
  checkWorkspace,
  heldChecker,
  plainEvidence,
  reportOn,
  staying,
} from "../../../support/saved/checks.js";
import { start } from "../../../support/saved/preparations.js";
import { id } from "../../../support/saved/saving.js";
import { withPostgres } from "../../../support/store/database.js";

const hourMs = 3_600_000;
const damaged = { message: "Stored evidence is not of what it is stored for" };

withPostgres("a finished check", (url, databaseName) => {
  const opening = decisions(url, databaseName);
  const workspaceOf = () => checkWorkspace(url(), opening);

  const edge = {
    alias: "send",
    connection: id("c1"),
    tool: "send",
    contract: "0".repeat(64) as Digest,
    basis: "pinned",
  } as const;

  it("of saves covers the ones before, a removed task among them, and never the draft after it", async () => {
    const workspace = await workspaceOf();
    const { target, other } = await createTasks(workspace, ["target", "other", "broken"]);
    const calling = createTask("caller", "// calls\n", [{ alias: "callee", select: "target" }]);
    const [caller] = completed(await workspace.save({ edits: [calling] })).result.tasks;
    await workspace.checks(checker()).draft.wake();
    expect(await workspace.pendingCheck()).toBeUndefined();

    const held = heldChecker();
    const { draft, selections } = workspace.checks(held.check);
    const removal = { op: "deleteTask", taskId: target?.taskId, cases: [], confirm: true };
    completed(await workspace.save({ versions: [target], edits: [removal] }));
    const early = draft.wake();
    const first = await held.begun(0);
    const edit = { op: "editTask", taskId: other?.taskId, source: "// other\n" };
    const newest = completed(await workspace.save({ versions: [other], edits: [edit] })).result.draftId;
    const late = draft.wake();
    const before = await workspace.feedback();
    held.answer(0, checkedAs(first));
    await early;
    // The first one came to an end, but its draft is not the draft any more.
    expect(await workspace.feedback()).toEqual(before);
    expect(await workspace.pendingCheck()).toMatchObject({ snapshotId: newest });

    const second = await held.begun(1);
    const coverage = { changed: [target?.taskId, other?.taskId].sort(), callers: [caller?.taskId] };
    expect(second.scope).toMatchObject({ draft: 4n, coverage });
    const broken = second.tasks.find(({ name }) => name === "broken")?.id;
    // Its link to the removed task is still there, and the other task was broken all along.
    const atFault = [id(caller?.taskId ?? ""), broken];
    held.answer(1, checkedAs(second, atFault));
    await late;
    expect(await workspace.pendingCheck()).toBeUndefined();
    const feedback = await workspace.feedback();
    expect(feedback).toMatchObject({ snapshotId: newest, scope: { draft: 4n, coverage } });
    const found = Object.fromEntries((feedback?.report.tasks ?? []).map(one => [one.taskId, one.findings.length]));
    expect(found).toEqual({ [String(other?.taskId)]: 0, [String(caller?.taskId)]: 1 });

    const review = selections.check(selectionOf("ann", newest), staying());
    const whole = await held.begun(2);
    held.answer(2, checkedAs(whole, atFault));
    const reviewed = await review;
    const tasks = reviewed.state === "checked" ? reviewed.report.tasks : [];
    expect(tasks.find(({ taskId }) => taskId === broken)?.findings).toHaveLength(1);
    expect(reviewed).not.toHaveProperty("validation");
    expect(await workspace.evidence()).toEqual([]);
  });

  /** A review and a test of a draft with one task, each with nothing wrong. */
  async function validated() {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const { draftId } = (await workspace.pool.query('SELECT draft_snapshot AS "draftId" FROM quasit_workspace'))
      .rows[0] as { draftId: string };
    const { selections } = workspace.checks(checker());
    const check = async (scope?: Parameters<typeof selectionOf>[2]) => {
      const result = await selections.check(selectionOf("ann", draftId, scope), staying());
      const validation = result.state === "checked" ? result.validation : undefined;
      if (!validation) {
        throw new Error(`No evidence: ${result.state}`);
      }
      return validation;
    };
    const read = (validationId: string) => readEvidence(workspace.pool, plainEvidence, validationId);
    return {
      workspace,
      draftId,
      read,
      full: await check(),
      test: await check({ kind: "test", root: id(a?.taskId ?? "") }),
    };
  }

  it("with nothing wrong is evidence of its subject for an hour, and leaves nothing else behind", async () => {
    const { workspace, draftId, read, full, test } = await validated();
    expect(full).toEqual({ validationId: full.validationId, expiresAt: start + hourMs, outstanding: [] });
    expect(await read(full.validationId)).toMatchObject({
      subject: { attemptId: full.validationId, snapshotId: draftId, scope: { kind: "review" } },
      context: { settings: workspace.context().settings },
      checkedAt: start,
      expiresAt: start + hourMs,
    });
    expect(await read(test.validationId)).toMatchObject({ subject: { scope: { kind: "test" } } });
    const stored = await workspace.evidence();
    expect(stored.map(({ scope }) => scope).sort()).toEqual(["full", "test"]);
    expect(await workspace.pins()).toEqual([]);
    expect(await workspace.checkAttempts()).toEqual([]);
    // It is no feedback on the draft, which still waits for its own check.
    expect(await workspace.feedback()).toBeUndefined();
    expect(await workspace.pendingCheck()).toMatchObject({ snapshotId: draftId });
  });

  /** What a checker can do to its argument, which its type keeps nobody from. */
  type Changeable = { -readonly [Key in keyof CheckSubject]: CheckSubject[Key] };
  const ofFirstTask = (subject: Changeable) => {
    subject.tasks = subject.tasks.slice(0, 1);
    return checkedAs(subject);
  };

  it.each<[string, (subject: Changeable) => CheckResult, object, readonly object[]]>([
    [
      "is of what was asked, whatever the checker does to its copy of that",
      subject => {
        const answer = checkedAs(subject);
        Object.assign(subject.scope, { kind: "test", root: subject.tasks[0]?.id });
        Object.assign(subject.tasks[0] ?? {}, { product: "other", abi: "other" });
        return answer;
      },
      { state: "checked" },
      [{ scope: "full" }],
    ],
    ["is none if the checker answered for the less that it made of it", ofFirstTask, { state: "unavailable" }, []],
    [
      "is none if the checker answered for a test in place of the review",
      subject => checkedAs({ ...subject, scope: { kind: "test", root: subject.tasks[0]?.id ?? id("") } }),
      { state: "unavailable" },
      [],
    ],
  ])("%s", async (_, answer, expected, stored) => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a", "b"]);
    const { snapshotId } = await workspace.pending(a?.taskId);
    const given: CheckSubject[] = [];
    const { selections } = workspace.checks(subject => {
      given.push(structuredClone(subject));
      return Promise.resolve(answer(subject));
    });
    expect(await selections.check(selectionOf("ann", snapshotId), staying())).toMatchObject(expected);
    const evidence = await workspace.evidence();
    expect(evidence).toMatchObject(stored);
    for (const { evidence: bytes } of evidence) {
      expect(plainEvidence.decode(bytes as Buffer).subject).toEqual(given[0]);
    }
  });

  it("of saves whose report is too long to store counts for nothing, and is made again later", async () => {
    const workspace = await workspaceOf();
    await createTasks(workspace, ["a"]);
    const long = { ...edge, connection: id("c".repeat(200)), tool: "t".repeat(200) };
    const report = withTask({ unresolved: Array.from({ length: 40_000 }, () => long) });
    let checks = 0;
    const { draft } = workspace.checks(subject => {
      checks += 1;
      return Promise.resolve({ state: "checked", attemptId: subject.attemptId, report: report(reportOn(subject)) });
    });
    await draft.wake();
    expect(workspace.failures).toMatchObject([{ code: codes.unavailable }]);
    expect(checks).toBe(1);
    expect(await workspace.feedback()).toBeUndefined();
    expect(await workspace.pendingCheck()).toBeDefined();
    expect(await workspace.checkAttempts()).toEqual([]);
  });

  it("can be activated only as a whole one, and the empty one of the start proves nothing", async () => {
    const { workspace, read, full, test } = await validated();
    const { pool, bootstrapValidation } = workspace;
    const activate = (validationId: string) =>
      pool.query(
        `INSERT INTO quasit_activation (id, predecessor, snapshot_id, settings_id, validation_id)
         SELECT $1, live.seq, saved.snapshot_id, saved.settings_id, saved.id
         FROM quasit_validation AS saved, quasit_activation AS live WHERE saved.id = $1`,
        [validationId],
      );
    await expect(activate(test.validationId)).rejects.toMatchObject({ code: "23503" });
    expect((await activate(full.validationId)).rowCount).toBe(1);
    await expect(pool.query("DELETE FROM quasit_validation WHERE id = $1", [full.validationId])).rejects.toMatchObject({
      code: "23503",
    });
    expect(await read(bootstrapValidation)).toBeUndefined();
    const expiries = await workspace.rowsOf("SELECT id, expires_at::float8 AS until FROM quasit_validation");
    expect(new Map(expiries.map(({ id: validationId, until }) => [validationId, until]))).toEqual(
      new Map<string, number | null>([
        [bootstrapValidation, null],
        [full.validationId, full.expiresAt],
        [test.validationId, test.expiresAt],
      ]),
    );
    expect(await read("unknown")).toBeUndefined();
  });

  it("is not read as evidence of anything but what it was of", async () => {
    const { workspace, read, full, test } = await validated();
    const { pool } = workspace;
    const bytesOf = async ({ validationId }: typeof full) =>
      (await pool.query("SELECT evidence FROM quasit_validation WHERE id = $1", [validationId])).rows[0] as {
        evidence: Buffer;
      };
    const set = (evidence: Uint8Array) =>
      pool.query("UPDATE quasit_validation SET evidence = $2 WHERE id = $1", [full.validationId, evidence]);
    const own = (await bytesOf(full)).evidence;
    const evidence = plainEvidence.decode(own);
    const { subject, context } = evidence;
    const altered = [
      { ...evidence, subject: { ...subject, scope: { kind: "test", root: subject.tasks[0]?.id ?? id("") } } },
      { ...evidence, subject: { ...subject, snapshotId: "other" } },
      { ...evidence, subject: { ...subject, contextId: "other" } },
      { ...evidence, subject: { ...subject, membershipDigest: "other" as Digest } },
      { ...evidence, context: { ...context, settings: { ...context.settings, id: "other" } } },
      { ...evidence, context: { ...context, connections: [] } },
    ] as const;
    await set((await bytesOf(test)).evidence);
    await expect(read(full.validationId)).rejects.toMatchObject(damaged);
    for (const one of altered) {
      await set(plainEvidence.encode(one));
      await expect(read(full.validationId)).rejects.toMatchObject(damaged);
    }
    await set(plainEvidence.encode({ ...evidence, subject: { ...subject, tasks: [] } }));
    await expect(read(full.validationId)).rejects.toMatchObject({
      message: expect.stringContaining("members") as string,
    });
    await set(own);
    await pool.query("UPDATE quasit_validation SET expires_at = expires_at + 1");
    await expect(read(full.validationId)).rejects.toMatchObject(damaged);
    await pool.query("UPDATE quasit_validation SET expires_at = expires_at - 1");
    expect(await read(full.validationId)).toEqual(evidence);
  });

  it.each<[string, (report: CheckReport) => CheckReport, boolean]>([
    ["an unasked connection", withTask({ unresolved: [edge] }), true],
    ["a task that was not checked whole", withTask({ isLocalComplete: false }), false],
    ["a blocked task", report => withTask({ blockedBy: [report.tasks[0]?.taskId ?? id("")] })(report), false],
    [
      "a fault of the workspace",
      report => ({ ...report, workspace: { findings: [{ code: "name", message: "It has a slash" }], omitted: 0 } }),
      false,
    ],
  ])("with %s tells it, and is evidence only where nothing is known to be wrong", async (_, change, isEvidence) => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const { snapshotId } = await workspace.pending(a?.taskId);
    const { selections } = workspace.checks(subject =>
      Promise.resolve({ state: "checked", attemptId: subject.attemptId, report: change(reportOn(subject)) }),
    );
    const result = await selections.check(selectionOf("ann", snapshotId), staying());
    expect(result.state).toBe("checked");
    expect(await workspace.evidence()).toHaveLength(isEvidence ? 1 : 0);
    if (isEvidence) {
      expect(result).toMatchObject({ validation: { outstanding: [{ taskId: a?.taskId, ...edge }] } });
    } else {
      expect(result).not.toHaveProperty("validation");
    }
  });
});

function withTask(changed: Partial<CheckReport["tasks"][number]>) {
  return (report: CheckReport): CheckReport => ({
    ...report,
    tasks: report.tasks.map(task => ({ ...task, ...changed })),
  });
}
