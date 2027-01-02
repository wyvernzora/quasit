import { expect, it } from "vitest";

import { decodeTask } from "../../../src/saved/save/authored.js";
import { saveDraft } from "../../../src/saved/save/save.js";
import { decisions } from "../../support/durable/decisions.js";
import {
  completed,
  createTask,
  createTasks,
  heldReads,
  principal,
  savedRows,
  savedWorkspace,
} from "../../support/durable/saves.js";
import { taskIdOf } from "../../support/saved/by-name.js";
import { withPostgres } from "../../support/store/database.js";

const edit = (task: { taskId: string } | undefined, source: string) => ({
  op: "editTask",
  taskId: task?.taskId,
  source,
});

withPostgres("a save of the draft", (url, databaseName) => {
  const opening = decisions(url, databaseName);
  const workspaceOf = () => savedWorkspace(url(), opening);

  it("gives its first result again after later saves and a publication, and happens once", async () => {
    const workspace = await workspaceOf();
    const command = await workspace.command({ edits: [createTask("greet")] });
    const first = completed(await saveDraft(workspace.saving, command));
    expect(first).toMatchObject({
      requestId: command.request.requestId,
      actor: principal,
      result: { tasks: [{ taskId: taskIdOf("greet") }], cases: [], diagnostics: [] },
      heads: { draftId: first.result.draftId, draftSeq: 1n, codeSeq: 0n, labelSeq: 1n, visibleSeq: 2n },
      check: { snapshotId: first.result.draftId, contextId: "x1", scope: { draft: 1n } },
    });
    const later = completed(await workspace.save({ edits: [createTask("shout")] }));
    await workspace.publish();
    const before = await savedRows(workspace.pool);
    const again = completed(await saveDraft(workspace.saving, command));
    expect(again.result).toEqual(first.result);
    expect(again.heads).toMatchObject({
      draftId: later.result.draftId,
      draftSeq: 2n,
      codeSeq: 1n,
      labelSeq: 2n,
      visibleSeq: 5n,
    });
    expect(again.check).toEqual(later.check);
    expect(await savedRows(workspace.pool)).toEqual(before);
    expect((await workspace.members()).names).toEqual(["greet", "shout"]);
  });

  it("keeps two saves of one base that touch different tasks, and refuses one that rests on what the other changed", async () => {
    const workspace = await workspaceOf();
    const { a, b, c } = await createTasks(workspace, ["a", "b", "c"]);
    const saw = await workspace.seen();
    const editA = await workspace.command({ versions: [a], edits: [edit(a, "// a\n")] }, saw);
    const editB = await workspace.command({ versions: [b], edits: [edit(b, "// b\n")] }, saw);
    const both = await Promise.all([saveDraft(workspace.saving, editA), saveDraft(workspace.saving, editB)]);
    const versions = both.map(one => completed(one).result.tasks[0]?.versionId);
    expect((await workspace.members()).versions).toEqual([...versions, c?.versionId]);
    const before = await savedRows(workspace.pool);
    const same = { versions: [a], edits: [edit(a, "// other\n")] };
    expect(await workspace.save(same, saw)).toMatchObject({
      state: "conflict",
      failed: { precondition: "version", taskId: a?.taskId, expected: a?.versionId, actual: versions[0] },
      heads: { draftSeq: 3n },
    });
    expect(await savedRows(workspace.pool)).toEqual(before);
  });

  it("links what was chosen once two tasks have swapped names between the choice and its save", async () => {
    const workspace = await workspaceOf();
    const { a, b, c } = await createTasks(workspace, ["a", "b", "c"]);
    const saw = await workspace.seen();
    const rename = (task: typeof a, name: string) => ({ op: "renameTask", taskId: task?.taskId, name });
    completed(await workspace.save({ versions: [a, b], edits: [rename(a, "b"), rename(b, "a")] }));
    const tools = [{ alias: "callee", target: { kind: "task", id: a?.taskId } }];
    const choosing = { versions: [c], edits: [{ op: "editTask", taskId: c?.taskId, tools }] };
    const [linked] = completed(await workspace.save(choosing, saw)).result.tasks;
    const { rows } = await workspace.pool.query("SELECT authored FROM quasit_task_version WHERE id = $1", [
      linked?.versionId,
    ]);
    expect(decodeTask((rows as { authored: Buffer }[])[0]?.authored ?? Buffer.of()).tools).toEqual(tools);
  });

  it("refuses edits that rest on a task that was edited and put back", async () => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    await workspace.publish();
    const saw = await workspace.seen();
    const [edited] = completed(await workspace.save({ versions: [a], edits: [edit(a, "// a\n")] })).result.tasks;
    await workspace.save({
      versions: [{ taskId: a?.taskId, versionId: edited?.versionId }],
      edits: [{ op: "discardTask", taskId: a?.taskId, liveVersionId: a?.versionId, cases: [], confirm: true }],
    });
    expect(await workspace.members()).toEqual({ names: ["a"], versions: [a?.versionId], cases: [] });
    const before = await savedRows(workspace.pool);
    expect(await workspace.save({ versions: [a], edits: [edit(a, "// late\n")] }, saw)).toMatchObject({
      state: "conflict",
      failed: { precondition: "unchanged", guard: ["task", a?.taskId], expected: "1", actual: "3" },
    });
    expect(await savedRows(workspace.pool)).toEqual(before);
  });

  it.each([
    ["saved again", { op: "editTask", source: "export default () => 1;\n" }],
    ["replaced by itself", { op: "replace", oldText: "1", newText: "1" }],
  ])("refuses a save that comes late, once the text before it was %s", async (_, back) => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const late = await workspace.command({ versions: [a], edits: [edit(a, "// late\n")] });
    const { check } = completed(await workspace.save({ versions: [a], edits: [{ ...back, taskId: a?.taskId }] }));
    expect(check?.scope).toMatchObject({ coverage: { changed: [a?.taskId] } });
    expect(await saveDraft(workspace.saving, late)).toMatchObject({
      state: "conflict",
      failed: { precondition: "unchanged", guard: ["task", a?.taskId], expected: "1", actual: "2" },
    });
    expect((await workspace.members()).versions).toEqual([a?.versionId]);
  });

  it("refuses a late save of a case in the same way", async () => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const adding = { edits: [{ op: "createCase", taskId: a?.taskId, name: "one", inputText: "{}" }] };
    const [one] = completed(await workspace.save(adding)).result.cases;
    const editing = (inputText: string) => ({
      versions: [{ caseId: one?.caseId, versionId: one?.versionId }],
      edits: [{ op: "editCase", caseId: one?.caseId, inputText }],
    });
    const late = await workspace.command(editing("[]"));
    completed(await workspace.save(editing("{}")));
    expect(await saveDraft(workspace.saving, late)).toMatchObject({
      state: "conflict",
      failed: { precondition: "unchanged", guard: ["case", one?.caseId] },
    });
  });

  it("refuses edits from before the whole draft was replaced, and from before a publication", async () => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    await workspace.publish();
    const saw = await workspace.seen();
    await createTasks(workspace, ["b"]);
    const { rows } = await workspace.pool.query(
      `SELECT draft_snapshot AS "draftId", live_activation AS "liveId" FROM quasit_workspace`,
    );
    completed(await workspace.save({ edits: [{ op: "discardDraft", ...rows[0], confirm: true }] }));
    expect(await workspace.members()).toMatchObject({ names: ["a"], versions: [a?.versionId] });
    const late = { versions: [a], edits: [edit(a, "// late\n")] };
    expect(await workspace.save(late, saw)).toMatchObject({
      state: "conflict",
      failed: { precondition: "unchanged", guard: "whole draft", expected: "1", actual: "3" },
    });
    const replaced = await workspace.seen();
    await workspace.publish();
    expect(await workspace.save(late, replaced)).toMatchObject({
      state: "conflict",
      failed: { precondition: "codeSeq", expected: "1", actual: "2" },
    });
  });

  it.each(["the case", "the removal"])("leaves no case without its task when %s is prepared first", async first => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const adding = await workspace.command({
      edits: [{ op: "createCase", taskId: a?.taskId, name: "one", inputText: "{}" }],
    });
    const removing = await workspace.command({
      versions: [a],
      edits: [{ op: "deleteTask", taskId: a?.taskId, cases: [], confirm: true }],
    });
    const [held, other] = first === "the case" ? [adding, removing] : [removing, adding];
    const { saving, selected, release } = heldReads(workspace.saving);
    const late = saveDraft(saving, held).catch((error: unknown) => error);
    await selected;
    completed(await saveDraft(workspace.saving, other));
    release();
    expect(await late).toMatchObject(first === "the case" ? { reason: "ownerless" } : { state: "conflict" });
    const { names, cases } = await workspace.members();
    expect({ names, owners: cases.map(({ taskId }) => taskId) }).toEqual(
      first === "the case" ? { names: [], owners: [] } : { names: ["a"], owners: [a?.taskId] },
    );
  });

  it("stamps the cases of both tasks when one moves, and of neither when a task is edited", async () => {
    const workspace = await workspaceOf();
    const { a, b } = await createTasks(workspace, ["a", "b"]);
    const inventories = async () => [
      await workspace.stamp("case inventory", a?.taskId ?? ""),
      await workspace.stamp("case inventory", b?.taskId ?? ""),
    ];
    const adding = { edits: [{ op: "createCase", taskId: a?.taskId, name: "one", inputText: "{}" }] };
    const [one] = completed(await workspace.save(adding)).result.cases;
    expect(await inventories()).toEqual(["2", undefined]);
    const seenAt = (versionId = one?.versionId) => [{ caseId: one?.caseId, versionId }];
    const editing = { versions: seenAt(), edits: [{ op: "editCase", caseId: one?.caseId, inputText: "[]" }] };
    const [edited] = completed(await workspace.save(editing)).result.cases;
    expect(await inventories()).toEqual(["3", undefined]);
    const moving = {
      versions: seenAt(edited?.versionId),
      edits: [{ op: "moveCase", caseId: one?.caseId, taskId: b?.taskId }],
    };
    completed(await workspace.save(moving));
    expect(await inventories()).toEqual(["4", "4"]);
    completed(await workspace.save({ versions: [a], edits: [edit(a, "// a\n")] }));
    expect(await inventories()).toEqual(["4", "4"]);
    expect(await workspace.stamp("task", a?.taskId ?? "")).toBe("5");
  });

  it("takes a version of Live without storing one, and refuses to discard what came and went since", async () => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    await workspace.publish();
    const [edited] = completed(await workspace.save({ versions: [a], edits: [edit(a, "// a\n")] })).result.tasks;
    const saw = await workspace.seen();
    const stored = async () => (await workspace.pool.query("SELECT FROM quasit_task_version")).rowCount;
    const versions = await stored();
    const restored = completed(
      await workspace.save({
        versions: [{ taskId: a?.taskId, versionId: edited?.versionId }],
        edits: [{ op: "discardTask", taskId: a?.taskId, liveVersionId: a?.versionId, cases: [], confirm: true }],
      }),
    );
    expect(restored.result.tasks).toEqual([a]);
    expect(await stored()).toBe(versions);
    const [gone] = completed(await workspace.save({ edits: [createTask("x")] })).result.tasks;
    await workspace.save({
      versions: [{ taskId: gone?.taskId, versionId: gone?.versionId }],
      edits: [{ op: "deleteTask", taskId: gone?.taskId, cases: [], confirm: true }],
    });
    const discard = {
      edits: [{ op: "discardTask", taskId: gone?.taskId, liveVersionId: null, cases: [], confirm: true }],
    };
    expect(await workspace.save(discard, saw)).toMatchObject({
      state: "conflict",
      failed: { precondition: "unchanged", guard: ["task", gone?.taskId], expected: "2", actual: "5" },
    });
    const { rows } = await workspace.pool.query("SELECT draft_snapshot AS id, draft_seq AS seq FROM quasit_workspace");
    const command = await workspace.command(discard);
    const nothing = completed(await saveDraft(workspace.saving, command));
    expect(nothing.result).toMatchObject({ draftId: (rows[0] as { id: string }).id, tasks: [], removedTasks: [] });
    expect(nothing.heads.draftSeq).toBe(5n);
    expect(nothing.check?.scope.draft).toBe(5n);
    expect(await saveDraft(workspace.saving, command)).toEqual(nothing);
  });
});
