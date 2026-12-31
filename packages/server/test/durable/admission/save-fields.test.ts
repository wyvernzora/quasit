import { expect, it } from "vitest";

import type { ObjectId, VersionId } from "../../../src/saved/identity/ids.js";
import { decodeCase, decodeTask } from "../../../src/saved/save/authored.js";
import { saveDraft } from "../../../src/saved/save/save.js";
import { decisions } from "../../support/durable/decisions.js";
import {
  completed,
  createTask,
  createTasks,
  savedRows,
  savedWorkspace,
  type SavedWorkspace,
} from "../../support/durable/saves.js";
import { accept } from "../../support/saved/saving.js";
import { withPostgres } from "../../support/store/database.js";

const contract = {
  description: " Says it\r\n",
  inputSchemaText: '{ "type":"object", "properties":{"10":{},"2":{"const":-0}} }\n',
  outputSchemaText: '{"type":"object","minProperties":1.0e0}',
  limitsText: '{"maxTokens" : 0}',
};
const answers = {
  inputText: '{ "10":-0,"2":1 }\r\n',
  expectedOutputText: " {}",
  fixtures: [
    { kind: "recorded", select: "helper", inputText: '{ "a":-0 }', outputText: "{}\r\n" },
    { kind: "mock", select: "helper", outputText: '{"secret":1,}' },
  ],
};

withPostgres("the contract of a task and the fixtures of a case in a save", (url, databaseName) => {
  const opening = decisions(url, databaseName);
  const workspaceOf = () => savedWorkspace(url(), opening);

  const authoredOf = async ({ pool }: SavedWorkspace, table: "task" | "case", version: string | undefined) => {
    const { rows } = await pool.query(`SELECT authored FROM quasit_${table}_version WHERE id = $1`, [version]);
    return (rows as { authored: Buffer }[])[0]?.authored ?? Buffer.of();
  };

  /** `helper`, and `main` with a case of its own that has answers for it. */
  async function withAnswers() {
    const workspace = await workspaceOf();
    const command = await workspace.command({
      edits: [
        { op: "createCase", taskName: "main", name: "one", ...answers },
        { ...createTask("main"), ...contract },
        createTask("helper"),
      ],
    });
    const outcome = completed(await saveDraft(workspace.saving, command));
    const { tasks, cases } = outcome.result;
    const idOf = (name: string) => tasks.find(task => task.name === name);
    return { workspace, command, outcome, main: idOf("main"), helper: idOf("helper"), one: cases[0] };
  }

  it("reads back exactly what was written, and tells its faults the same in every retry", async () => {
    const { workspace, command, outcome, main, helper, one } = await withAnswers();
    expect(decodeTask(await authoredOf(workspace, "task", main?.versionId))).toMatchObject(contract);
    const link = { spelling: "helper", target: { kind: "task", id: helper?.taskId } };
    expect(decodeCase(await authoredOf(workspace, "case", one?.versionId))).toStrictEqual({
      ...answers,
      name: "one",
      taskId: main?.taskId,
      fixtures: [
        { kind: "recorded", link, inputText: '{ "a":-0 }', outputText: "{}\r\n" },
        { kind: "mock", link, outputText: '{"secret":1,}' },
      ],
    });
    const { diagnostics, omittedDiagnostics } = outcome.result;
    expect(diagnostics).toEqual([
      {
        subject: { kind: "case", caseId: one?.caseId, field: "fixtures", fixture: 1, part: "outputText" },
        code: "malformed",
        message: "This is not well-formed JSON",
      },
    ]);
    expect(omittedDiagnostics).toBe(0);

    // The answer is lost, and by the time of the retry the draft is another one.
    completed(await workspace.save({ edits: [createTask("later")] }));
    const before = await savedRows(workspace.pool);
    expect(completed(await saveDraft(workspace.saving, command)).result).toEqual(outcome.result);
    const receipts = await workspace.pool.query("SELECT saved::text AS row FROM quasit_command_receipt AS saved");
    expect(JSON.stringify(receipts.rows)).not.toContain(Buffer.from("secret").toString("hex"));
    expect(await savedRows(workspace.pool)).toEqual(before);
  });

  it.each([
    ["the description", '"description":" Says it', '"description":"Says it'],
    ["the input schema", String.raw`{\"const\":-0}`, String.raw`{\"const\":0}`],
    ["the output schema", "1.0e0", "1"],
    ["the limits", String.raw`{\"maxTokens\" : 0}`, "{}"],
    ["the expected output", '"expectedOutputText":" {}"', '"expectedOutputText":"{}"'],
    ["whether anything is expected", '"expectedOutputText":" {}",', ""],
    ["an answer", String.raw`{\"secret\":1,}`, "{}"],
    ["the input of an answer", String.raw`{ \"a\":-0 }`, String.raw`{ \"a\":0 }`],
    ["the kind of an answer", '"kind":"mock"', String.raw`"kind":"recorded","inputText":"{}"`],
    ["the target of an answer", '"select":"helper"', '"select":"main"'],
  ])("takes a request for another once %s is another", async (_field, written, other) => {
    const { workspace, command } = await withAnswers();
    const before = await savedRows(workspace.pool);
    const body = JSON.stringify(command.request);
    expect(body).toContain(written);
    const { principal } = command.receipt;
    const altered = await accept(body.replace(written, other), {
      principal,
      installationId: command.request.installationId,
    });
    expect(await saveDraft(workspace.saving, altered)).toMatchObject({ state: "refused", reason: "conflict" });
    expect(await savedRows(workspace.pool)).toEqual(before);
  });

  it("changes a case without its task, and has the owners before and after checked", async () => {
    const { workspace, main, helper, one } = await withAnswers();
    await workspace.pool.query("DELETE FROM quasit_draft_check");
    const stamps = () =>
      Promise.all([
        workspace.stamp("task", main?.taskId ?? ""),
        workspace.stamp("case inventory", main?.taskId ?? ""),
        workspace.stamp("case inventory", helper?.taskId ?? ""),
        workspace.stamp("case", one?.caseId ?? ""),
      ]);
    expect(await stamps()).toEqual(["1", "1", undefined, "1"]);
    const versions = [{ caseId: one?.caseId, versionId: one?.versionId }];
    const fixtures = [{ kind: "mock", retain: 1, outputText: "{}" }];
    const edited = completed(
      await workspace.save({ versions, edits: [{ op: "editCase", caseId: one?.caseId, fixtures }] }),
    );
    expect(edited.result).toMatchObject({ tasks: [], cases: [{ caseId: one?.caseId }], diagnostics: [] });
    expect((await workspace.members()).versions.toSorted()).toEqual([main?.versionId, helper?.versionId].toSorted());
    expect(await stamps()).toEqual(["1", "2", undefined, "2"]);
    expect(edited.check?.scope).toMatchObject({ coverage: { changed: [main?.taskId], callers: [] } });

    const moved = completed(
      await workspace.save({
        versions: [{ caseId: one?.caseId, versionId: edited.result.cases[0]?.versionId }],
        reads: [{ taskId: helper?.taskId, versionId: helper?.versionId }],
        edits: [{ op: "moveCase", caseId: one?.caseId, taskId: helper?.taskId }],
      }),
    );
    expect(await stamps()).toEqual(["1", "3", "3", "3"]);
    const both = [main?.taskId, helper?.taskId].toSorted();
    expect(moved.check?.scope).toMatchObject({ coverage: { changed: both } });
    const { fixtures: kept } = decodeCase(await authoredOf(workspace, "case", moved.result.cases[0]?.versionId));
    expect(kept).toMatchObject([{ link: { target: { kind: "task", id: helper?.taskId } } }]);
  });

  it("refuses an answer for a name that something else took since, and one that was kept by no place", async () => {
    const { workspace, helper, one } = await withAnswers();
    const saw = await workspace.seen();
    completed(
      await workspace.save({
        versions: [{ taskId: helper?.taskId, versionId: helper?.versionId }],
        edits: [
          { op: "deleteTask", taskId: helper?.taskId, cases: [], confirm: true },
          { ...createTask("helper"), description: "Another" },
        ],
      }),
    );
    const before = await savedRows(workspace.pool);
    const versions = [{ caseId: one?.caseId, versionId: one?.versionId }];
    const answering = (fixture: object) => ({
      versions,
      edits: [{ op: "editCase", caseId: one?.caseId, fixtures: [{ kind: "mock", outputText: "{}", ...fixture }] }],
    });
    expect(await workspace.save(answering({ select: "helper" }), saw)).toMatchObject({
      state: "conflict",
      failed: { precondition: "unchanged", guard: ["task name", "helper"], expected: "1", actual: "2" },
    });
    await expect(workspace.save(answering({ retain: 2 }))).rejects.toMatchObject({ reason: "malformed" });
    expect(await savedRows(workspace.pool)).toEqual(before);
    // What is kept still stands for the task that is gone.
    const kept = completed(await workspace.save(answering({ retain: 0 }), saw)).result.cases[0];
    const { fixtures } = decodeCase(await authoredOf(workspace, "case", kept?.versionId));
    expect(fixtures).toMatchObject([{ link: { target: { kind: "task", id: helper?.taskId } } }]);
  });

  it("puts back the answers of Live, and keeps every version that a set selects", async () => {
    const { workspace, one } = await withAnswers();
    const { pool } = workspace;
    await workspace.publish();
    const caseVersion = (versionId?: VersionId) => ({ caseId: one?.caseId, versionId });
    const edit = { op: "editCase", caseId: one?.caseId, expectedOutputText: null, fixtures: [] };
    const edited = completed(await workspace.save({ versions: [caseVersion(one?.versionId)], edits: [edit] }));
    const [replaced] = edited.result.cases;
    expect(decodeCase(await authoredOf(workspace, "case", replaced?.versionId))).toMatchObject({
      expectedOutputText: null,
      fixtures: [],
    });
    const discard = { op: "discardCase", caseId: one?.caseId, liveVersionId: one?.versionId, confirm: true };
    const restored = completed(
      await workspace.save({ versions: [caseVersion(replaced?.versionId)], edits: [discard] }),
    );
    expect(restored.result.cases).toEqual([one]);
    const remove = (version?: VersionId) => pool.query("DELETE FROM quasit_case_version WHERE id = $1", [version]);
    await expect(remove(replaced?.versionId)).rejects.toMatchObject({ code: "23503" });
    await pool.query("DELETE FROM quasit_snapshot WHERE id = $1", [edited.result.draftId]);
    expect((await remove(replaced?.versionId)).rowCount).toBe(1);
    await expect(remove(one?.versionId)).rejects.toMatchObject({ code: "23503" });
    const kept = await authoredOf(workspace, "case", one?.versionId);
    expect(decodeCase(kept).fixtures).toHaveLength(2);
    expect((await workspace.members()).cases).toHaveLength(1);
  });

  it("has the callers of a task checked when only its contract is another, and leaves their versions", async () => {
    const workspace = await workspaceOf();
    const { b } = await createTasks(workspace, ["b"]);
    const calling = createTask("a", "// calls\n", [{ alias: "callee", select: "b" }]);
    const [a] = completed(await workspace.save({ edits: [calling] })).result.tasks;
    await workspace.pool.query("DELETE FROM quasit_draft_check");
    const taskId = b?.taskId as ObjectId | undefined;
    const saved = completed(
      await workspace.save({
        versions: [b],
        edits: [{ op: "editTask", taskId, outputSchemaText: '{"type":"object" }' }],
      }),
    );
    expect(saved.result.tasks.map(task => task.taskId)).toEqual([taskId]);
    expect((await workspace.members()).versions).toEqual([a?.versionId, saved.result.tasks[0]?.versionId]);
    expect(saved.check?.scope).toMatchObject({ coverage: { changed: [taskId], callers: [a?.taskId] } });
  });
});
