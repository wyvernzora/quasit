import { expect, expectTypeOf, it, vi } from "vitest";

import { SavedChecker } from "../../../src/saved/check/checker.js";
import { CheckGrant } from "../../../src/saved/check/grant.js";
import { storedCalls } from "../../../src/saved/check/read/selection.js";
import type { PreparationRequest } from "../../../src/saved/prepare/outcome.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { decisions } from "../../support/durable/decisions.js";
import { completed, createTask } from "../../support/durable/saves.js";
import { preparer } from "../../support/processes.js";
import { taskIdOf } from "../../support/saved/by-name.js";
import { preparationWorkspace } from "../../support/saved/preparations.js";
import { reportOf, verdicts } from "../../support/saved/reports.js";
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
    const coordinator = workspace.coordinator((request: PreparationRequest) => tasks.prepare(request));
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
      statements,
      options,
      prepareAll: (snapshotId: string) => coordinator.prepare({ snapshotId, tasks: "all" }),
      check: async (asked: Parameters<typeof checkStored>[1]) => reportOf(await checkStored(options, asked)),
    };
  }

  const productsRead = (statements: readonly string[]) => statements.filter(text => text.includes("outcome.product,"));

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
    const versionOf = (name: string) => result.tasks.find(({ taskId }) => taskId === taskIdOf(name))?.versionId;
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
    const verdictOf = (name: string) =>
      verdicts(report)[String(result.tasks.find(({ taskId }) => taskId === taskIdOf(name))?.taskId)];
    expect(["a", "b", "c"].map(verdictOf)).toEqual(["blocked", "incomplete", "valid"]);

    await workspace.pool.query("DELETE FROM quasit_task_outcome WHERE version_id = $1", [versionOf("b")]);
    const grant = CheckGrant.forStoredSave({ ...subject, scope: { kind: "save", draft: 1n, coverage: "all" } });
    expect(await new SavedChecker(workspace.options).check(grant, plainContext)).toEqual(damaged);

    await workspace.pool.query("UPDATE quasit_task_version SET authored = 'none' WHERE id = $1", [versionOf("b")]);
    const calls = await storedCalls(workspace.pool, grant);
    expect(["a", "b", "c"].map(name => calls.get(taskIdOf(name)))).toEqual([[taskIdOf("b")], null, []]);
  });
});
