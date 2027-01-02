import { expect, it } from "vitest";

import {
  type CheckSelection,
  type HeldSelection,
  holdSelection,
  releaseSelection,
} from "../../../../src/saved/check/selection/decisions.js";
import { decisions } from "../../../support/durable/decisions.js";
import { completed, createTask } from "../../../support/durable/saves.js";
import { taskIdOf } from "../../../support/saved/by-name.js";
import {
  askedTest,
  checkingWorkspace,
  type CheckingWorkspace,
  collected,
  selectionOf,
} from "../../../support/saved/checking.js";
import { id } from "../../../support/saved/saving.js";
import { withPostgres } from "../../../support/store/database.js";

const hourMs = 3_600_000;

withPostgres("a selection that someone wants checked", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** Two tasks, `a` with a case, in a snapshot that is no longer the draft. */
  async function withSelection() {
    const workspace = await checkingWorkspace(url(), opening);
    const edits = [createTask("a"), createTask("b"), { op: "createCase", taskName: "a", name: "one", inputText: "{}" }];
    const { result } = completed(await workspace.save({ edits }));
    const taskOf = (name: string) => id(result.tasks.find(({ taskId }) => taskId === taskIdOf(name))?.taskId ?? "");
    completed(await workspace.save({ edits: [createTask("later")] }));
    return {
      workspace,
      snapshotId: result.draftId,
      a: taskOf("a"),
      b: taskOf("b"),
      caseId: String(result.cases[0]?.caseId),
    };
  }

  const hold = ({ stores, rules }: CheckingWorkspace, selection: CheckSelection) =>
    stores.decide(({ db }) => holdSelection(db, rules, selection));
  const release = ({ stores, rules }: CheckingWorkspace, held: HeldSelection) =>
    stores.decide(({ db }) => releaseSelection(db, rules, held));

  async function held(workspace: CheckingWorkspace, selection: CheckSelection) {
    const result = await hold(workspace, selection);
    if (result.state !== "held") {
      throw new Error(`Not held: ${result.state}`);
    }
    const { pinId, request, actor } = result;
    return { pinId, request, actor };
  }

  it("is pinned once for each request, and never follows the draft", async () => {
    const { workspace, snapshotId, a, caseId } = await withSelection();
    const scope = askedTest(a, { given: { caseId } });
    const first = await held(workspace, selectionOf("ann", snapshotId, scope));
    const second = await held(workspace, selectionOf("ben", snapshotId, scope));
    expect(second.request).toEqual(first.request);
    expect(first.request.snapshotId).toBe(snapshotId);
    expect(second.pinId).not.toBe(first.pinId);
    expect(await release(workspace, first)).toBeUndefined();
    expect(await collected(workspace, snapshotId)).toBe(false);
    expect(await release(workspace, second)).toBeUndefined();
    expect(await collected(workspace, snapshotId)).toBe(true);
    expect(await hold(workspace, selectionOf("ann", snapshotId, scope))).toEqual({ state: "stale" });
  });

  it("is refused for a task or a case that the snapshot does not have there, and pins nothing", async () => {
    const { workspace, snapshotId, a, b, caseId } = await withSelection();
    const unknown = { state: "refused", reason: "unknown member" };
    for (const scope of [
      askedTest(id("gone")),
      askedTest(b, { given: { caseId } }),
      askedTest(a, { given: { caseId: "gone" } }),
    ]) {
      expect(await hold(workspace, selectionOf("ann", snapshotId, scope))).toEqual(unknown);
    }
    expect(await hold(workspace, selectionOf("eve", "gone"))).toEqual({ state: "refused", reason: "unauthorized" });
    expect(await hold(workspace, selectionOf("ann", "gone"))).toEqual({ state: "stale" });
    expect(await workspace.pins()).toEqual([]);
  });

  it("gives its request nothing once it expired, its actor may not or the context is another", async () => {
    const { workspace, snapshotId } = await withSelection();
    const early = await held(workspace, selectionOf("ann", snapshotId));
    await workspace.setClock(hourMs - 1);
    const late = await held(workspace, selectionOf("ann", snapshotId));
    const revoked = await held(workspace, selectionOf("ben", snapshotId));
    await workspace.setClock(hourMs);
    expect(await release(workspace, early)).toEqual({ state: "expired" });
    workspace.allowed.delete("ben");
    expect(await release(workspace, revoked)).toEqual({ state: "refused", reason: "unauthorized" });
    workspace.setContext({ settings: { ...workspace.context().settings, digest: "others" } });
    expect(await release(workspace, late)).toEqual({ state: "stale" });
    expect(await workspace.pins()).toEqual([]);
  });

  it("removes the pins that nobody released once they expired", async () => {
    const { workspace, snapshotId } = await withSelection();
    await held(workspace, selectionOf("ann", snapshotId));
    await workspace.setClock(hourMs);
    await held(workspace, selectionOf("ben", snapshotId));
    expect(await workspace.pins()).toMatchObject([{ actor: "ben" }]);
  });

  it.each(["the collection", "the request"])("is whole or stale when %s comes first", async first => {
    const { workspace, snapshotId } = await withSelection();
    const collector = await workspace.collector();
    const ask = () => hold(workspace, selectionOf("ann", snapshotId));
    if (first === "the collection") {
      await collector.lock();
      const late = ask();
      await collector.isWaitedFor();
      expect(await collector.collect(snapshotId)).toBe(true);
      await collector.end();
      expect(await late).toEqual({ state: "stale" });
      expect(await workspace.pins()).toEqual([]);
      return;
    }
    const pinned = Promise.withResolvers<undefined>();
    const committing = Promise.withResolvers<undefined>();
    const asked = workspace.stores.decide(async ({ db }) => {
      const result = await holdSelection(db, workspace.rules, selectionOf("ann", snapshotId));
      pinned.resolve(undefined);
      await committing.promise;
      return result;
    });
    await pinned.promise;
    const collecting = collector.lock();
    await collector.isWaiting();
    committing.resolve(undefined);
    expect(await asked).toMatchObject({ state: "held" });
    await collecting;
    expect(await collector.collect(snapshotId)).toBe(false);
    await collector.end();
  });
});
