import { expect, expectTypeOf, it, vi } from "vitest";

import { SavedChecker } from "../../../src/saved/check/checker.js";
import { CheckGrant } from "../../../src/saved/check/grant.js";
import type { SaveScope } from "../../../src/saved/check/queue.js";
import { isClean, isSound } from "../../../src/saved/check/result.js";
import { storedCalls } from "../../../src/saved/check/read/selection.js";
import { subjectOf } from "../../../src/saved/check/subject.js";
import type { PreparationRequest } from "../../../src/saved/prepare/outcome.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { decisions } from "../../support/durable/decisions.js";
import { completed, createTask } from "../../support/durable/saves.js";
import { preparer } from "../../support/processes.js";
import { preparationWorkspace } from "../../support/saved/preparations.js";
import { reportOf, verdicts } from "../../support/saved/reports.js";
import { id } from "../../support/saved/saving.js";
import { objectOf } from "../../support/saved/selections.js";
import { answering, checkStored, plainContext, storedSubject } from "../../support/saved/stored-checks.js";
import { withPostgres } from "../../support/store/database.js";

// A process that loads the real formats can take seconds to start on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const count = (type: string) => JSON.stringify(objectOf({ count: type }));
const callee = { ...createTask("b", "export default () => ({ count: 1 });\n"), outputSchemaText: count("number") };
const caller = {
  ...createTask(
    "a",
    `import type { Context } from "./types.js";
export default async (_: object, { tools }: Context) => ({ next: (await tools.callee({})).count + 1 });
`,
    [{ alias: "callee", select: "b" }],
  ),
  outputSchemaText: JSON.stringify(objectOf({ next: "number" })),
};

withPostgres("a check of a stored selection", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** A workspace whose tasks one process prepares and checks. */
  async function checking() {
    const workspace = await preparationWorkspace(url(), opening);
    const tasks = preparer();
    const prepare = vi.fn((request: PreparationRequest) => tasks.prepare(request));
    const coordinator = workspace.coordinator(prepare);
    /** What the statements ask for, and what they get. */
    const statements: string[] = [];
    const reads: Queryable = {
      query: (text, values) => {
        statements.push(text);
        return workspace.pool.query(text, values);
      },
    };
    const options = { reads, contracts: answering(), check: tasks.check.bind(tasks) };
    return {
      ...workspace,
      prepare,
      statements,
      options,
      prepareAll: (snapshotId: string) => coordinator.prepare({ snapshotId, tasks: "all" }),
      check: async (asked: Parameters<typeof checkStored>[1]) => reportOf(await checkStored(options, asked)),
    };
  }

  const productsRead = (statements: readonly string[]) => statements.filter(text => text.includes("outcome.product,"));

  it("a caller whose product stays is refused once the result of what it calls changes", async () => {
    const workspace = await checking();
    const { result } = completed(await workspace.save({ edits: [caller, callee] }));
    const [a, b] = ["a", "b"].map(name => result.tasks.find(task => task.name === name));
    await workspace.prepareAll(result.draftId);
    const before = await storedSubject(workspace.pool, { snapshotId: result.draftId });
    expect(isClean(await workspace.check({ snapshotId: result.draftId }))).toBe(true);

    const edit = {
      op: "editTask",
      taskId: b?.taskId,
      outputSchemaText: count("string"),
      source: 'export default () => ({ count: "1" });\n',
    };
    const saved = completed(
      await workspace.save({ versions: [{ taskId: b?.taskId, versionId: b?.versionId }], edits: [edit] }),
    );
    const snapshotId = saved.result.draftId;
    await workspace.prepareAll(snapshotId);
    expect(workspace.prepare.mock.calls.map(([{ name }]) => name).toSorted()).toEqual(["a", "b", "b"]);
    const after = await storedSubject(workspace.pool, { snapshotId });
    const productOf = (tasks: typeof after.tasks) => tasks.find(({ name }) => name === "a")?.product;
    expect(productOf(after.tasks)).toBe(productOf(before.tasks));
    expect(productOf(after.tasks)).toMatch(/^[0-9a-f]{64}$/);

    const scope: SaveScope = { kind: "save", draft: 2n, coverage: saved.check?.scope.coverage ?? "all" };
    for (const asked of [{ snapshotId }, { snapshotId, scope }]) {
      const report = await workspace.check(asked);
      expect(verdicts(report)).toEqual({ [String(a?.taskId)]: "invalid TS2322", [String(b?.taskId)]: "valid" });
      expect(isSound(report)).toBe(false);
    }
  });

  it("a second save takes over what the first asked for, also what is gone since", async () => {
    const workspace = await checking();
    const broken = { ...callee, name: "broken", outputSchemaText: count("string") };
    const other = createTask("other", undefined, [{ alias: "callee", select: "gone" }]);
    const first = completed(await workspace.save({ edits: [caller, callee, other, createTask("gone"), broken] }));
    const task = (name: string) => {
      const found = first.result.tasks.find(one => one.name === name);
      return { taskId: found?.taskId ?? "", versionId: found?.versionId ?? "" };
    };
    await workspace.pool.query("DELETE FROM quasit_draft_check");
    const edit = {
      op: "editTask",
      taskId: task("b").taskId,
      outputSchemaText: count("string"),
      source: 'export default () => ({ count: "1" });\n',
    };
    await workspace.save({ versions: [task("b")], edits: [edit] });
    const removal = { op: "deleteTask", taskId: task("gone").taskId, cases: [], confirm: true };
    const second = completed(await workspace.save({ versions: [task("gone")], edits: [removal] }));
    const scope = second.check?.scope;
    expect(scope?.coverage).toMatchObject({ changed: [task("b").taskId, task("gone").taskId].toSorted() });

    const snapshotId = second.result.draftId;
    await workspace.prepareAll(snapshotId);
    const report = await workspace.check({ snapshotId, ...(scope && { scope }) });
    expect(verdicts(report)).toEqual({
      [task("a").taskId]: "invalid TS2322",
      [task("b").taskId]: "valid",
      [task("other").taskId]: "invalid broken_link",
    });
    // The unrelated task is left alone by the save, and keeps a review from passing.
    const review = await workspace.check({ snapshotId });
    expect(verdicts(review)).toMatchObject({ [task("broken").taskId]: "invalid TS2322" });
    expect(isSound(review)).toBe(false);
  });

  it("a task that was not prepared yet is not checked whole, and is once it was", async () => {
    const workspace = await checking();
    const { result } = completed(await workspace.save({ edits: [caller, callee] }));
    const report = await workspace.check({ snapshotId: result.draftId });
    const idOf = (name: string) => String(result.tasks.find(task => task.name === name)?.taskId);
    expect(verdicts(report)).toEqual({ [idOf("a")]: "blocked", [idOf("b")]: "incomplete" });
    await workspace.prepareAll(result.draftId);
    expect(isClean(await workspace.check({ snapshotId: result.draftId }))).toBe(true);
  });

  it("who may not see a selection causes no read of it", async () => {
    const workspace = await checking();
    const { result } = completed(await workspace.save({ edits: [callee] }));
    await workspace.prepareAll(result.draftId);
    const subject = await storedSubject(workspace.pool, { snapshotId: result.draftId });
    const mayCheck = vi.fn(() => Promise.resolve(false));
    expect(await CheckGrant.forActor(subject, "stranger", mayCheck)).toBeUndefined();
    expect(mayCheck).toHaveBeenCalledWith("stranger", subject);
    const checker = new SavedChecker(workspace.options);
    // Nothing but a grant is taken, whatever it looks like.
    expectTypeOf({ subject }).not.toExtend<CheckGrant>();
    await expect(checker.check({ subject } as never, plainContext)).rejects.toThrow("not granted");
    expect(workspace.statements).toEqual([]);

    const grant = await CheckGrant.forActor(subject, "someone", () => Promise.resolve(true));
    expect(grant && (await checker.check(grant, plainContext)).state).toBe("checked");
    expect(productsRead(workspace.statements)).toHaveLength(1);
  });

  it("nobody reads a task or a product before it is known that they may", async () => {
    const workspace = await checking();
    const { result } = completed(await workspace.save({ edits: [caller, callee] }));
    const asked = { snapshotId: result.draftId };
    await workspace.prepareAll(result.draftId);
    const refused = checkStored(workspace.options, asked, () => Promise.resolve(false));
    await expect(refused).rejects.toThrow("Not granted");
    const contents = () => workspace.statements.filter(text => /[^.(]authored FROM|outcome\.product,/.test(text));
    expect(contents()).toEqual([]);
    expect(await checkStored(workspace.options, asked)).toMatchObject({ state: "checked" });
    expect(contents()).toHaveLength(3);
  });

  it("what a selection calls is not read of one that is too large", async () => {
    const workspace = await checking();
    const { result } = completed(await workspace.save({ edits: [caller, callee] }));
    const subject = await storedSubject(workspace.pool, { snapshotId: result.draftId });
    const grant = CheckGrant.forStoredSave({ ...subject, scope: { kind: "save", draft: 1n, coverage: "all" } });
    const { rows } = await workspace.pool.query(
      "SELECT sum(octet_length(authored))::int AS bytes FROM quasit_task_version",
    );
    const { bytes } = rows[0] as { bytes: number };
    expect([...(await storedCalls(workspace.options.reads, grant, { recordBytes: bytes })).values()]).not.toContain(
      null,
    );
    for (const [limits, lengthsRead] of [
      [{ recordBytes: bytes - 1 }, 1],
      [{ members: 1 }, 0],
    ] as const) {
      workspace.statements.length = 0;
      const refused = storedCalls(workspace.options.reads, grant, limits);
      await expect(refused).rejects.toMatchObject({ reason: "selection_too_large" });
      expect(workspace.statements).toHaveLength(lengthsRead);
      expect(workspace.statements.filter(text => !text.includes("octet_length"))).toEqual([]);
    }
  });

  it("a selection that is too large is refused by its length alone", async () => {
    const workspace = await checking();
    const { result } = completed(await workspace.save({ edits: [caller, callee] }));
    const snapshotId = result.draftId;
    await workspace.prepareAll(snapshotId);
    const { rows } = await workspace.pool
      .query(`SELECT sum(octet_length(authored) + octet_length(product))::int AS bytes
      FROM quasit_task_version JOIN quasit_task_outcome ON version_id = id`);
    const { bytes } = rows[0] as { bytes: number };
    const within = { ...workspace.options, limits: { recordBytes: bytes } };
    expect(await checkStored(within, { snapshotId })).toMatchObject({ state: "checked" });
    const unavailable = { state: "unavailable", attemptId: "attempt", reason: "selection_too_large" };
    const subject = await storedSubject(workspace.pool, { snapshotId });
    for (const limits of [{ recordBytes: bytes - 1 }, { members: 1 }]) {
      workspace.statements.length = 0;
      const grant = await CheckGrant.forActor(subject, "someone", () => Promise.resolve(true));
      expect(grant && (await new SavedChecker({ ...workspace.options, limits }).check(grant, plainContext))).toEqual(
        unavailable,
      );
      expect(workspace.statements.filter(text => !text.includes("octet_length"))).toEqual([]);
    }
  });

  it("bytes that are gone or are not those of the snapshot blame nobody", async () => {
    const workspace = await checking();
    const { result } = completed(await workspace.save({ edits: [caller, callee, { ...callee, name: "c" }] }));
    const snapshotId = result.draftId;
    await workspace.prepareAll(snapshotId);
    const versionOf = (name: string) => result.tasks.find(task => task.name === name)?.versionId;
    const subject = await storedSubject(workspace.pool, { snapshotId });
    const without = CheckGrant.forStoredSave({
      ...subject,
      tasks: subject.tasks.map(task => ({ ...task, calls: [] })),
      scope: { kind: "save", draft: 1n, coverage: "all" },
    });
    const damaged = { state: "unavailable", attemptId: "attempt", reason: "damaged_record" };
    expect(await new SavedChecker(workspace.options).check(without, plainContext)).toEqual(damaged);
    await workspace.pool.query("UPDATE quasit_task_outcome SET product = '[1]' WHERE version_id = $1", [
      versionOf("b"),
    ]);
    const report = await workspace.check({ snapshotId });
    const verdictOf = (name: string) => verdicts(report)[String(result.tasks.find(task => task.name === name)?.taskId)];
    expect(["a", "b", "c"].map(verdictOf)).toEqual(["blocked", "incomplete", "valid"]);

    await workspace.pool.query("DELETE FROM quasit_task_outcome WHERE version_id = $1", [versionOf("b")]);
    const grant = CheckGrant.forStoredSave({ ...subject, scope: { kind: "save", draft: 1n, coverage: "all" } });
    expect(await new SavedChecker(workspace.options).check(grant, plainContext)).toEqual(damaged);

    await workspace.pool.query("UPDATE quasit_task_version SET authored = 'none' WHERE id = $1", [versionOf("b")]);
    const calls = await storedCalls(workspace.pool, grant);
    expect(subject.tasks.map(({ id: taskId }) => calls.get(taskId))).toEqual([subject.tasks[0]?.calls, null, []]);
  });

  it("a check is of its own context, snapshot, root and case alone", async () => {
    const workspace = await checking();
    const test = { op: "createCase", taskName: "b", name: "one", inputText: "{}", fixtures: [] };
    const { result } = completed(await workspace.save({ edits: [caller, callee, test] }));
    const snapshotId = result.draftId;
    await workspace.prepareAll(snapshotId);
    const taskId = (name: string) => id(result.tasks.find(task => task.name === name)?.taskId ?? "");
    const caseId = result.cases[0]?.caseId ?? "";
    const scope = { kind: "test", root: taskId("b"), caseId } as const;
    const subject = await storedSubject(workspace.pool, { snapshotId, scope });
    expect(isClean(await workspace.check({ snapshotId, scope }))).toBe(true);

    expect(() => subjectOf({ ...subject, scope: { ...scope, root: taskId("a") } })).toThrow("not one of the task's");
    expect(() => subjectOf({ ...subject, scope: { kind: "test", root: id("gone") } })).toThrow("not in the snapshot");
    const stale = subject.cases.map(one => ({ ...one, version: "earlier" as never }));
    expect(() => subjectOf({ ...subject, cases: stale })).toThrow("not those of the snapshot");
    const grant = await CheckGrant.forActor(subject, "someone", () => Promise.resolve(true));
    const later = { ...plainContext, generations: { ...plainContext.generations, policy: "p2" } };
    expect(grant && (await new SavedChecker(workspace.options).check(grant, later))).toMatchObject({
      reason: "context_changed",
    });
  });
});
