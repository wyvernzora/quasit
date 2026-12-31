import { expect, it, vi } from "vitest";

import { UnknownCommitError } from "../../../dist/store/lock/decision.js";
import { saveDraft } from "../../../src/saved/save/save.js";
import type { Saving } from "../../../src/saved/save/selection.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { retireReceipts } from "../../../src/store/saved/receipts/store.js";
import { decisions, replace, thrownBy } from "../../support/durable/decisions.js";
import {
  completed,
  createTask,
  createTasks,
  heldReads,
  savedRows,
  savedWorkspace,
  type SavedWorkspace,
} from "../../support/durable/saves.js";
import { fakeKey } from "../../support/fake-key.js";
import { withPostgres } from "../../support/store/database.js";

const connection = { id: "k1", name: "tickets" };

/** Calls `after` once a statement of a decision that writes is done, with how many have been. */
function watchWrites(saving: Saving, after: (written: number) => Promise<void>): Saving {
  let written = 0;
  const watched = (db: Queryable): Queryable => ({
    query: async (text, values) => {
      const answer = await db.query(text, values);
      if (/^(INSERT|UPDATE)/.test(text)) {
        written += 1;
        await after(written);
      }
      return answer;
    },
  });
  return { ...saving, decide: work => saving.decide(scope => work({ ...scope, db: watched(scope.db) })) };
}

withPostgres("the commit of a save", (url, databaseName) => {
  const opening = decisions(url, databaseName);
  const workspaceOf = () => savedWorkspace(url(), opening);

  /** Send the command, and have `commit` stand in for the COMMIT of the decision that saves. */
  async function losing(workspace: SavedWorkspace, commit: Parameters<typeof replace>[2]) {
    const command = await workspace.command({ edits: [createTask("a")] });
    const { saving, session } = workspace;
    const contextOf = vi.fn(saving.contextOf);
    const { saving: held, selected, release } = heldReads({ ...saving, contextOf });
    const outcome = thrownBy(saveDraft(held, command));
    await selected;
    replace(session, "COMMIT", commit);
    release();
    expect(await outcome).toMatchObject({ thrown: expect.any(UnknownCommitError) as Error });
    // One decision that selects and one that saves.
    expect(contextOf).toHaveBeenCalledTimes(2);
    await workspace.stores.lost;
    return command;
  }

  it("is found whole by the next owner when only the answer was lost", async () => {
    const workspace = await workspaceOf();
    const { stream } = workspace.session.connection;
    const command = await losing(workspace, async query => {
      stream.pause();
      void query("COMMIT").catch(() => undefined);
      await vi.waitFor(async () => {
        expect(await workspace.seen()).toMatchObject({ draftSeq: "1" });
      }, 10_000);
      throw new Error("Query read timeout");
    });
    const next = await workspace.takeOver();
    const before = await savedRows(workspace.pool);
    const found = completed(await saveDraft(next.saving, command));
    expect(found).toMatchObject({ result: { tasks: [{ name: "a" }] }, heads: { draftSeq: 1n } });
    expect(await savedRows(workspace.pool)).toEqual(before);
  });

  it("is done once by the next owner when it never reached the database", async () => {
    const workspace = await workspaceOf();
    const command = await losing(workspace, () => Promise.reject(new Error("Query read timeout")));
    const next = await workspace.takeOver();
    expect(await workspace.members()).toMatchObject({ names: [] });
    const saved = completed(await saveDraft(next.saving, command));
    expect(saved.heads.draftSeq).toBe(1n);
    expect(completed(await saveDraft(next.saving, command))).toEqual(saved);
    expect((await workspace.members()).names).toEqual(["a"]);
  });

  it("shows nothing until it is there, and leaves nothing when any of its writes fails", async () => {
    const workspace = await workspaceOf();
    const command = await workspace.command({
      edits: [createTask("a"), { op: "createCase", taskName: "a", name: "one", inputText: "{}" }],
    });
    const before = await savedRows(workspace.pool);
    const all = Promise.withResolvers<undefined>();
    const failure = new Error("The write failed");
    // The receipt, two versions, the set, its tasks and cases, the heads, the stamps, the check and the result.
    const writes = 10;
    for (let failing = 1; failing <= writes; failing += 1) {
      const saving = watchWrites(workspace.saving, written =>
        written === failing ? Promise.reject(failure) : Promise.resolve(),
      );
      await expect(saveDraft(saving, command), String(failing)).rejects.toMatchObject({ cause: failure });
      expect(await savedRows(workspace.pool), String(failing)).toEqual(before);
    }
    const held = Promise.withResolvers<undefined>();
    const saving = watchWrites(workspace.saving, async written => {
      if (written === writes) {
        all.resolve(undefined);
        await held.promise;
      }
    });
    const saved = saveDraft(saving, command);
    await all.promise;
    expect(await savedRows(workspace.pool)).toEqual(before);
    held.resolve(undefined);
    completed(await saved);
    const { names, cases } = await workspace.members();
    expect({ names, cases: cases.length }).toEqual({ names: ["a"], cases: 1 });
  });

  it("is refused to another sender, request, key or epoch, and once its receipt is gone", async () => {
    const workspace = await workspaceOf();
    const { saving, present, pool } = workspace;
    const command = await workspace.command({ edits: [createTask("a")] });
    const first = completed(await saveDraft(saving, command));
    const before = await savedRows(pool);
    const altered = { ...command, receipt: { ...command.receipt, preconditions: Buffer.from("others") } };
    expect(await saveDraft(saving, altered)).toMatchObject({ state: "refused", reason: "conflict" });
    const other = { ...command, receipt: { ...command.receipt, principal: "other@example.test" } };
    expect(await saveDraft(saving, other)).toMatchObject({ state: "refused", reason: "conflict" });
    expect(await saveDraft({ ...saving, receiptKey: fakeKey(8) }, command)).toMatchObject({ reason: "conflict" });
    present.maySave = false;
    expect(await saveDraft(saving, command)).toEqual({
      state: "refused",
      requestId: command.request.requestId,
      reason: "unauthorized",
    });
    present.maySave = true;
    const unseen = await workspace.command({ edits: [createTask("b")] });
    expect(await saveDraft({ ...saving, receiptKey: fakeKey(8) }, unseen)).toMatchObject({ reason: "invalid" });
    const foreign = { ...command, request: { ...command.request, installationId: "another" } };
    expect(await saveDraft(saving, foreign)).toMatchObject({ state: "refused", reason: "installation" });
    expect(await savedRows(pool)).toEqual(before);
    await workspace.stores.close();
    const restarted = await workspace.takeOver();
    expect(await saveDraft(restarted.saving, command)).toEqual(first);
    await pool.query("UPDATE quasit_workspace SET restore_epoch = 1");
    expect(await saveDraft(restarted.saving, command)).toMatchObject({ state: "refused", reason: "restoreEpoch" });
    await pool.query("UPDATE quasit_workspace SET restore_epoch = 0");
    // As once the window has closed and its receipts are retired.
    await pool.query("UPDATE quasit_command_receipt SET expires_at = 1");
    await retireReceipts(pool, "0", 1);
    await pool.query("UPDATE quasit_command_receipt_floor SET retired_through = $1", [Number.MAX_SAFE_INTEGER]);
    expect(await saveDraft(restarted.saving, command)).toMatchObject({ state: "refused", reason: "expired" });
    expect(await workspace.members()).toMatchObject({ names: ["a"] });
  });

  it("asks for a check of all that is unchecked, with whatever calls a changed task", async () => {
    const workspace = await workspaceOf();
    const { a, b } = await createTasks(workspace, ["a", "b"]);
    const calling = (name: string) => createTask(name, "// calls\n", [{ alias: "callee", select: name.slice(-1) }]);
    const callers = completed(await workspace.save({ edits: [calling("to-a"), calling("to-b")] })).result.tasks;
    const [toA, toB] = callers;
    await workspace.pool.query("DELETE FROM quasit_draft_check");
    completed(
      await workspace.save({ versions: [a], edits: [{ op: "editTask", taskId: a?.taskId, source: "// a\n" }] }),
    );
    // From now on it calls the other task.
    const relinked = {
      versions: [{ taskId: toA?.taskId, versionId: toA?.versionId }, b],
      edits: [
        { op: "editTask", taskId: toA?.taskId, tools: [{ alias: "callee", select: "b" }] },
        { op: "editTask", taskId: b?.taskId, source: "// b\n" },
      ],
    };
    const last = completed(await workspace.save(relinked));
    await workspace.stores.close();
    const restarted = await workspace.takeOver();
    const nothing = {
      edits: [{ op: "discardTask", taskId: "none", liveVersionId: null, cases: [], confirm: true }],
    };
    const { check } = completed(await saveDraft(restarted.saving, await workspace.command(nothing)));
    expect(check).toEqual({
      snapshotId: last.result.draftId,
      contextId: "x1",
      scope: {
        kind: "save",
        draft: 4n,
        coverage: {
          changed: [a?.taskId, b?.taskId, toA?.taskId].sort(),
          callers: [toA?.taskId, toB?.taskId].sort(),
        },
      },
    });
    expect((await workspace.pool.query("SELECT FROM quasit_validation")).rowCount).toBe(1);
  });

  it("prefers a receipt to a conflict that was prepared before it", async () => {
    const workspace = await workspaceOf();
    const ahead = { ...(await workspace.seen()), draftSeq: "1" };
    // Prepared on the draft from before, it comes from the future.
    const command = await workspace.command({ edits: [createTask("a")] }, ahead);
    const { saving, selected, release } = heldReads(workspace.saving);
    const late = saveDraft(saving, command);
    await selected;
    await createTasks(workspace, ["b"]);
    const saved = completed(await saveDraft(workspace.saving, command));
    const before = await savedRows(workspace.pool);
    release();
    expect(await late).toEqual(saved);
    expect(await savedRows(workspace.pool)).toEqual(before);
  });

  it("stores nothing that was prepared before a publication", async () => {
    const workspace = await workspaceOf();
    const { saving, selected, release } = heldReads(workspace.saving);
    const late = saveDraft(saving, await workspace.command({ edits: [createTask("a")] }));
    await selected;
    await workspace.publish();
    const before = await savedRows(workspace.pool);
    release();
    expect(await late).toMatchObject({
      state: "conflict",
      failed: { precondition: "codeSeq", expected: "0", actual: "1" },
    });
    expect(await savedRows(workspace.pool)).toEqual(before);
  });

  it("believes no conflict of a draft or a context that is no longer selected", async () => {
    const workspace = await workspaceOf();
    const { present } = workspace;
    const ahead = { ...(await workspace.seen()), draftSeq: "1" };
    const late = heldReads(workspace.saving);
    const moved = saveDraft(late.saving, await workspace.command({ edits: [createTask("a")] }, ahead));
    await late.selected;
    await createTasks(workspace, ["b"]);
    late.release();
    expect(completed(await moved).heads.draftSeq).toBe(2n);
    // A name with a slash refuses every draft, until the settings are changed.
    present.context = { ...present.context, connections: [{ ...connection, name: "a/b" }] as never };
    const command = await workspace.command({ edits: [createTask("c")] });
    const held = heldReads(workspace.saving);
    const changed = saveDraft(held.saving, command);
    await held.selected;
    present.context = { contextId: "x2", builtins: [], connections: [connection] as never };
    held.release();
    expect(completed(await changed).check).toMatchObject({ contextId: "x2", scope: { coverage: "all" } });
  });

  it("writes nothing for a text that grows too large, or while what it goes by keeps changing", async () => {
    const workspace = await workspaceOf();
    const { saving } = workspace;
    const source = "x".repeat(1_000_000);
    const [large] = completed(await workspace.save({ edits: [createTask("large", source + "end")] })).result.tasks;
    const before = await savedRows(workspace.pool);
    const growing = {
      versions: [{ taskId: large?.taskId, versionId: large?.versionId }],
      edits: [{ op: "replace", taskId: large?.taskId, oldText: "end", newText: "y".repeat(50_000) }],
    };
    expect(await workspace.save(growing)).toMatchObject({
      state: "conflict",
      failed: { precondition: "textBytes", edit: 0, field: "source" },
    });
    let context = 0;
    const restless: Saving = {
      ...saving,
      contextOf: () => {
        context += 1;
        return Promise.resolve({ contextId: String(context), builtins: [], connections: [] });
      },
    };
    const command = await workspace.command({ edits: [createTask("a")] });
    expect(await saveDraft(restless, command)).toEqual({ state: "busy", requestId: command.request.requestId });
    expect(await savedRows(workspace.pool)).toEqual(before);
    completed(await saveDraft(saving, command));
  });

  it("goes on when the draft it was reading was replaced and removed, and rejects when it is still selected", async () => {
    const workspace = await workspaceOf();
    const { pool, saving } = workspace;
    const { a } = await createTasks(workspace, ["a"]);
    const { rows } = await pool.query("SELECT draft_snapshot AS id FROM quasit_workspace");
    const held = heldReads(saving);
    const late = saveDraft(held.saving, await workspace.command({ edits: [createTask("c")] }));
    await held.selected;
    await createTasks(workspace, ["b"]);
    await pool.query("DELETE FROM quasit_snapshot WHERE id = $1", [(rows[0] as { id: string }).id]);
    held.release();
    completed(await late);
    expect((await workspace.members()).names).toEqual(["a", "b", "c"]);
    await pool.query("DELETE FROM quasit_snapshot_task WHERE task_id = $1", [a?.taskId]);
    await expect(workspace.save({ edits: [createTask("d")] })).rejects.toThrow("A saved set cannot be read whole");
  });
});
