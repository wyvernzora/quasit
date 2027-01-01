import { randomUUID } from "node:crypto";

import { expect, it } from "vitest";

import type { Sender } from "@quasit/api";
import {
  activateReview,
  examineReview,
  listActivations,
  listTaskChanges,
  openReview,
  readWorkspace,
} from "@quasit/api/internal";

import { decisions } from "../../support/durable/decisions.js";
import { completed, createTask } from "../../support/durable/saves.js";
import { apiWorkspace, refusalOf, there } from "../../support/saved/api.js";
import { withPostgres } from "../../support/store/database.js";

const sound = "export default () => ({});\n";
const settings = { op: "setServer", limits: {}, captureConversation: true, maxSessions: null, failureTaskId: null };

/** Make live again what this activation did, by a review of it. */
async function rolledBack(via: Sender, targetId: string) {
  const commandId = async () => `${(await readWorkspace({ via })).requestWindow}.${randomUUID()}`;
  const candidate = { operation: "rollback", targetId } as const;
  const review = await openReview({ ...candidate, requestId: await commandId(), caseIds: [] }, { via });
  const reviewId = review.state === "completed" ? review.result.reviewId : review.state;
  expect(await examineReview(reviewId, {}, { via })).toMatchObject({ state: "finished" });
  const command = { ...candidate, requestId: await commandId(), reviewId, message: "Back" };
  expect(await activateReview(command, { via })).toMatchObject({ state: "completed" });
}

withPostgres("the history of a saved task", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("has in pages what made the task another one, and no other activation", async () => {
    const { via, pool, save, publish, operations } = await apiWorkspace(url(), opening);
    const created = completed(await save({ edits: [createTask("one", sound), createTask("other", sound)] }));
    const [one, other] = created.result.tasks.map(({ taskId, versionId }) => ({ taskId, versionId }));
    const { taskId, versionId: first } = there(one);
    const liveNow = async () => {
      const { heads, liveSnapshotId } = await readWorkspace({ via });
      return { activationId: heads.liveId, snapshotId: liveSnapshotId };
    };
    /** Edit the version of a task and make the draft live. */
    const published = async (original: { readonly taskId: string; readonly versionId: string }, edit: object) => {
      const edits = [{ ...edit, taskId: original.taskId }];
      const { result } = completed(await save({ versions: [original], edits }));
      await publish();
      return result.tasks[0]?.versionId ?? "";
    };
    await publish();
    const second = await published({ taskId, versionId: first }, { op: "renameTask", name: "renamed" });
    const renamed = await liveNow();
    await published(there(other), { op: "editTask", description: "Another" });
    await published({ taskId, versionId: second }, { op: "deleteTask", cases: [], confirm: true });
    const removed = await liveNow();
    await rolledBack(via, renamed.activationId);
    expect(await operations.change([settings])).toMatchObject({ state: "completed" });
    const { draftId, liveId } = (await readWorkspace({ via })).heads;
    completed(await save({ edits: [{ op: "discardDraft", draftId, liveId, confirm: true }] }));
    const third = await published({ taskId, versionId: second }, { op: "editTask", description: "Edited" });
    const edited = await liveNow();
    for (let count = 0; count < 47; count += 1) {
      const { snapshotId } = count % 2 === 0 ? renamed : edited;
      await pool.query("UPDATE quasit_workspace SET draft_snapshot = $1", [snapshotId]);
      await publish();
    }

    const page = await listTaskChanges(taskId, {}, { via });
    expect(page.changes).toHaveLength(50);
    const rest = await listTaskChanges(taskId, { after: there(page.next) }, { via });
    expect(rest).toEqual({ changes: [expect.anything(), expect.anything()] });
    const changes = [...page.changes, ...rest.changes];
    const told = changes.slice(46).map(({ operation, message, version }) => [operation, message, version]);
    const asRenamed = { versionId: second, name: "renamed" };
    const asEdited = { versionId: third, name: "renamed" };
    expect(told).toEqual([
      ["publication", "", asRenamed],
      ["publication", "", asEdited],
      ["rollback", "Back", asRenamed],
      ["publication", "", null],
      ["publication", "", asRenamed],
      ["publication", "", { versionId: first, name: "one" }],
    ]);
    expect(changes[49]).toMatchObject(removed);
    const sequences = changes.map(({ activationSeq }) => Number(activationSeq));
    expect(sequences).toEqual(sequences.toSorted((one, next) => next - one));
    const [live] = (await listActivations({}, { via })).activations;
    expect(changes[0]?.activatedAt).toBe(live?.activatedAt);

    expect(await listTaskChanges("never", {}, { via })).toEqual({ changes: [] });
    const gone = refusalOf(listTaskChanges(taskId, { after: "gone" }, { via }));
    expect(await gone).toEqual({ status: 404, code: "not_found" });
  });
});
