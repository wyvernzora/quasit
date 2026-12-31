import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import type { SavedCheckOptions } from "../../../../src/saved/check/open.js";
import { decisions } from "../../../support/durable/decisions.js";
import { completed, createTask, createTasks } from "../../../support/durable/saves.js";
import { collected, selectionOf } from "../../../support/saved/checking.js";
import { checkedAs, checker, checkWorkspace, heldChecker, staying } from "../../../support/saved/checks.js";
import { id } from "../../../support/saved/saving.js";
import { withPostgres } from "../../../support/store/database.js";

const hourMs = 3_600_000;

withPostgres("the checks of selections", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  async function withTasks(...names: string[]) {
    const workspace = await checkWorkspace(url(), opening);
    const { result } = completed(await workspace.save({ edits: names.map(name => createTask(name)) }));
    return { workspace, snapshotId: result.draftId, tasks: result.tasks.map(({ taskId }) => id(taskId)) };
  }

  /** Resolves once so many requests hold their selection. */
  const pinned = (workspace: Awaited<ReturnType<typeof withTasks>>["workspace"], count: number) =>
    expect.poll(async () => (await workspace.pins()).length, { timeout: 15_000 }).toBe(count);

  /** A check of a snapshot that the actors wait for, whose tasks are being prepared until `goOn`. */
  async function preparing(...actors: string[]) {
    const { workspace, snapshotId } = await withTasks("a");
    const held = heldChecker();
    const isPrepared = Promise.withResolvers<undefined>();
    const isAsked = Promise.withResolvers<undefined>();
    const prepare = async () => {
      isAsked.resolve(undefined);
      await isPrepared.promise;
    };
    const { selections } = workspace.checks(held.check, { prepare });
    const waiting = [];
    for (const actor of actors) {
      waiting.push(selections.check(selectionOf(actor, snapshotId), staying()));
      await pinned(workspace, waiting.length);
    }
    await isAsked.promise;
    const goOn = () => {
      isPrepared.resolve(undefined);
    };
    return { workspace, held, waiting: Promise.all(waiting), goOn };
  }

  it("are one for equal requests, whose selections are held apart until it ends", async () => {
    const { workspace, snapshotId } = await withTasks("a");
    const held = heldChecker();
    const { selections } = workspace.checks(held.check);
    const early = selections.check(selectionOf("ann", snapshotId), staying());
    const subject = await held.begun(0);
    // The first pin ends while the check goes on, and the ones after it do not.
    await workspace.pool.query("UPDATE quasit_selection_pin SET expires_at = '2023-11-14 22:13:21Z'");
    const gone = new AbortController();
    const left = selections.check(selectionOf("ben", snapshotId), gone.signal);
    const kept = selections.check(selectionOf("ben", snapshotId), staying());
    await pinned(workspace, 3);
    gone.abort();
    await expect(left).rejects.toMatchObject({ code: codes.cancelled });
    await workspace.setClock(2_000);
    completed(await workspace.save({ edits: [createTask("later")] }));
    expect(await workspace.pins()).toHaveLength(3);
    expect(await collected(workspace, snapshotId)).toBe(false);

    held.answer(0, checkedAs(subject));
    expect(await early).toEqual({ state: "expired" });
    const result = await kept;
    expect(result).toMatchObject({ state: "checked", validation: { validationId: subject.attemptId } });
    await pinned(workspace, 0);
    expect(held.subjects).toHaveLength(1);
    expect(held.subjects[0]).not.toHaveProperty("actor");
    expect(held.subjects[0]?.snapshotId).toBe(snapshotId);
  });

  it("give a result to nobody who may not have it by then, whoever shares the check", async () => {
    const { workspace, snapshotId } = await withTasks("a");
    const held = heldChecker();
    const { selections } = workspace.checks(held.check);
    const ann = selections.check(selectionOf("ann", snapshotId), staying());
    const ben = selections.check(selectionOf("ben", snapshotId), staying());
    const subject = await held.begun(0);
    await pinned(workspace, 2);
    workspace.allowed.delete("ben");
    held.answer(0, checkedAs(subject));
    expect(await ann).toMatchObject({ state: "checked" });
    expect(await ben).toEqual({ state: "refused", reason: "unauthorized" });
  });

  it("are of what was asked for, whatever becomes of the request afterwards", async () => {
    const { workspace, snapshotId, tasks } = await withTasks("a", "b");
    const [a = id(""), b = id("")] = tasks;
    const isOpen = Promise.withResolvers<undefined>();
    const decide: SavedCheckOptions["decide"] = async work => {
      await isOpen.promise;
      return workspace.stores.decide(work);
    };
    const held = heldChecker();
    const { selections } = workspace.checks(held.check, { decide });
    const scope = { kind: "test" as const, root: a };
    const selection = selectionOf("ann", snapshotId, scope);
    const waiting = selections.check(selection, staying());
    scope.root = b;
    Object.assign(selection, { actor: "eve", snapshotId: "other" });
    isOpen.resolve(undefined);
    expect(await Promise.race([held.begun(0), waiting])).toMatchObject({
      snapshotId,
      scope: { kind: "test", root: a },
    });
    expect(await workspace.pins()).toMatchObject([{ actor: "ann", snapshot_id: snapshotId, root_task: a }]);
    held.answer(0, checkedAs(await held.begun(0)));
    expect(await waiting).toMatchObject({ state: "checked" });
  });

  it("are not begun for a caller that has already gone", async () => {
    const { workspace, snapshotId } = await withTasks("a");
    let decided = 0;
    const decide: SavedCheckOptions["decide"] = work => {
      decided += 1;
      return workspace.stores.decide(work);
    };
    const { selections } = workspace.checks(checker(), { decide });
    const gone = selections.check(selectionOf("ann", snapshotId), AbortSignal.abort());
    await expect(gone).rejects.toMatchObject({ code: codes.cancelled });
    expect(decided).toBe(0);
  });

  it("give no result and store none once nobody's selection holds", async () => {
    const { workspace, snapshotId } = await withTasks("a");
    const held = heldChecker();
    const { selections } = workspace.checks(held.check);
    const waiting = selections.check(selectionOf("ann", snapshotId), staying());
    const subject = await held.begun(0);
    await workspace.pool.query("UPDATE quasit_selection_pin SET expires_at = '2023-11-14 22:13:21Z'");
    await workspace.setClock(2_000);
    held.answer(0, checkedAs(subject));
    expect(await waiting).toEqual({ state: "expired" });
    expect(await workspace.evidence()).toEqual([]);
  });

  it("have nothing prepared or checked for someone who may not ask", async () => {
    const { workspace, snapshotId } = await withTasks("a");
    const held = heldChecker();
    const prepared: unknown[] = [];
    const prepare = (request: unknown) => {
      prepared.push(request);
      return Promise.resolve();
    };
    const { selections } = workspace.checks(held.check, { prepare });
    const refused = await selections.check(selectionOf("eve", snapshotId), staying());
    expect(refused).toEqual({ state: "refused", reason: "unauthorized" });
    expect([prepared, held.subjects]).toEqual([[], []]);
  });

  it("give everyone a result of their own, which nobody else can change", async () => {
    const { waiting, held, goOn } = await preparing("ann", "ben");
    goOn();
    held.answer(0, checkedAs(await held.begun(0)));
    const [ann, ben] = await waiting;
    const before = structuredClone(ben);
    if (ann?.state !== "checked") {
      throw new Error("Nothing was checked");
    }
    Object.assign(ann.report.tasks[0] ?? {}, { isLocalComplete: false });
    Object.assign(ann.validation ?? {}, { expiresAt: 0 });
    expect(ann).not.toEqual(before);
    expect(ben).toEqual(before);
  });

  it("tell of a failure once, however many waited for the check", async () => {
    const { workspace, snapshotId } = await withTasks("a");
    const held = heldChecker();
    const { selections } = workspace.checks(held.check);
    const waiting = ["ann", "ann", "ben"].map(actor => selections.check(selectionOf(actor, snapshotId), staying()));
    await held.begun(0);
    await pinned(workspace, 3);
    held.fail(0, new Error("The checker crashed"));
    expect(await Promise.all(waiting)).toEqual(waiting.map(() => ({ state: "unavailable" })));
    expect(workspace.failures).toMatchObject([{ message: "The checker crashed" }]);

    const refused = selections.check(selectionOf("ann", snapshotId), staying());
    await held.begun(1);
    workspace.allowed.delete("ann");
    held.fail(1, new Error("It crashed again"));
    expect(await refused).toEqual({ state: "refused", reason: "unauthorized" });
    expect(workspace.failures.slice(1)).toMatchObject([{ message: "It crashed again" }]);
  });

  it("are not begun once the only one who waits may not have them made", async () => {
    const { workspace, snapshotId, tasks } = await withTasks("a");
    const held = heldChecker();
    const prepared: string[] = [];
    const prepare: SavedCheckOptions["prepare"] = ({ scope }) => {
      prepared.push(scope.kind);
      return Promise.resolve();
    };
    const { selections } = workspace.checks(held.check, { prepare });
    const scope = { kind: "test", root: tasks[0] ?? id("") } as const;
    const before = selections.check(selectionOf("ben", snapshotId, scope), staying());
    const subject = await held.begun(0);
    const waiting = selections.check(selectionOf("ann", snapshotId), staying());
    await pinned(workspace, 2);
    workspace.allowed.delete("ann");
    held.answer(0, checkedAs(subject));
    await before;
    void held.begun(1).then(unwanted => {
      held.answer(1, checkedAs(unwanted));
    });
    expect(await waiting).toEqual({ state: "refused", reason: "unauthorized" });
    expect(prepared).toEqual(["test"]);
    expect(held.subjects).toHaveLength(1);
  });

  it("are not made once the only one who waits may not have them made", async () => {
    const { workspace, held, waiting, goOn } = await preparing("ann");
    workspace.allowed.delete("ann");
    goOn();
    void held.begun(0).then(subject => {
      held.answer(0, checkedAs(subject));
    });
    expect(await waiting).toEqual([{ state: "refused", reason: "unauthorized" }]);
    expect(held.subjects).toEqual([]);
    expect(await workspace.evidence()).toEqual([]);
  });

  it.each(["ann", "ben"])("are made for the other of two who wait once %s may not have them", async revoked => {
    const { workspace, held, waiting, goOn } = await preparing("ann", "ben");
    workspace.allowed.delete(revoked);
    goOn();
    void held.begun(0).then(subject => {
      held.answer(0, checkedAs(subject));
    });
    const refusal = { state: "refused", reason: "unauthorized" };
    expect(await waiting).toMatchObject(
      ["ann", "ben"].map(actor => (actor === revoked ? refusal : { state: "checked" })),
    );
    expect(await workspace.evidence()).toHaveLength(1);
  });

  it.each<[string, string, number]>([
    ["count once they were begun, though the one who asked gets nothing", "1", 1],
    ["count for nothing where that made the context another", "2", 0],
  ])("%s", async (_, permissions, stored) => {
    const { workspace, held, waiting, goOn } = await preparing("ann");
    goOn();
    const subject = await held.begun(0);
    workspace.allowed.delete("ann");
    const { generations } = workspace.context();
    workspace.setContext({ generations: { ...generations, permissions } });
    held.answer(0, checkedAs(subject));
    expect(await waiting).toEqual([{ state: "refused", reason: "unauthorized" }]);
    expect(await workspace.evidence()).toHaveLength(stored);
  });

  it("are refused as busy where too many wait, and hold nothing of what was refused", async () => {
    const { workspace, snapshotId, tasks } = await withTasks(
      ...Array.from({ length: 10 }, (_, at) => `task-${String(at)}`),
    );
    const held = heldChecker();
    const { selections } = workspace.checks(held.check);
    const ask = (at: number) => {
      const root = tasks[at] ?? id("");
      return selections.check(selectionOf("ann", snapshotId, { kind: "test", root }), staying());
    };
    const first = ask(0);
    await held.begun(0);
    // Eight different ones wait for the one that runs.
    const waiting = [1, 2, 3, 4, 5, 6, 7, 8].map(ask);
    await pinned(workspace, 9);
    expect(await ask(9)).toEqual({ state: "busy" });
    expect(await workspace.pins()).toHaveLength(9);
    // Joining one takes no place in the queue, but no more than so many requests are open.
    const joined = Array.from({ length: 55 }, () => ask(1));
    expect(await ask(1)).toEqual({ state: "busy" });
    await pinned(workspace, 64);
    for (const at of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
      held.answer(at, checkedAs(await held.begun(at)));
    }
    const results = await Promise.all([first, ...waiting, ...joined]);
    expect(results.map(({ state }) => state)).toEqual(results.map(() => "checked"));
    expect(held.subjects).toHaveLength(9);
    expect(await workspace.pins()).toEqual([]);
  });

  it("start again for a later request, which gets evidence of its own", async () => {
    const { workspace, snapshotId } = await withTasks("a");
    const { selections } = workspace.checks(checker());
    const ask = () => selections.check(selectionOf("ann", snapshotId), staying());
    const first = await ask();
    await workspace.setClock(hourMs);
    await createTasks(workspace, ["later"]);
    expect(await ask()).not.toEqual(first);
    expect(await workspace.evidence()).toHaveLength(2);
  });
});
