import { expect, it } from "vitest";

import { acknowledgeReview, activateReview, examineReview, listActivations, readWorkspace } from "@quasit/api/internal";

import { decisions } from "../../support/durable/decisions.js";
import { createTask } from "../../support/durable/saves.js";
import { apiWorkspace, refusalOf, there } from "../../support/saved/api.js";
import { commandId, finished, opened, published, saved, settled } from "../../support/saved/commands.js";
import { withPostgres } from "../../support/store/database.js";

/** A tool of the one connection that there is. Its server cannot be asked, so its author pins what it takes. */
const unasked = {
  ...{ alias: "send", target: { kind: "connection", id: "c1", tool: "send" } },
  expected: { input: { type: "object" }, output: { type: "object" } },
};

const sound = "export default () => ({});\n";

withPostgres("the reviews of the saved workspace", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("publishes what was reviewed once all of it is accepted, rolls it back and answers a retry", async () => {
    const { via } = await apiWorkspace(url(), opening);
    const { draftId, tasks } = await saved(via, [createTask("one", sound, [unasked])]);
    const { heads: before, liveSnapshotId } = await readWorkspace({ via });
    const { reviewId } = await opened(via);
    const view = await finished(via, reviewId);
    const { taskId, versionId } = there(tasks[0]);
    expect(view).toMatchObject({
      review: { reviewId, snapshotId: draftId, draftSeq: "1", targetId: null, liveId: before.liveId },
      changes: {
        ...{ tasks: [{ taskId, before: null, after: versionId, fields: [] }], cases: [] },
        names: [{ taskId, name: "one" }],
      },
      required: [{ taskId, alias: "send", connectionId: "c1", tool: "send", basis: "pinned" }],
      acknowledged: [],
      notRequired: 0,
    });
    const requestId = await commandId(via);
    const publication = { operation: "publication", requestId, reviewId, message: "The first" } as const;
    await expect(activateReview(publication, { via })).rejects.toMatchObject({
      status: 409,
      body: { code: "conflict", reason: "acknowledgement" },
    });
    await expect(acknowledgeReview(reviewId, { itemIds: ["nobody"] }, { via })).rejects.toMatchObject({
      status: 422,
      body: { code: "rejected", reason: "unknown_item" },
    });
    const itemIds = view.required.map(({ itemId }) => itemId);
    const accepted = { state: "acknowledged", acknowledged: itemIds };
    expect(await acknowledgeReview(reviewId, { itemIds }, { via })).toEqual(accepted);
    const first = settled(await activateReview(publication, { via }));
    expect(first.result).toMatchObject({ operation: "publication", predecessorId: before.liveId, snapshotId: draftId });
    const targetId = before.liveId;
    const back = await opened(via, { operation: "rollback", targetId });
    await finished(via, back.reviewId);
    const rollback = { operation: "rollback", reviewId: back.reviewId, targetId, message: "" } as const;
    const { heads } = settled(await activateReview({ ...rollback, requestId: await commandId(via) }, { via }));
    expect(await activateReview(publication, { via })).toEqual({ ...first, heads });
    const after = await readWorkspace({ via });
    expect([after.liveSnapshotId, after.heads.draftId]).toEqual([liveSnapshotId, draftId]);
    const { activations } = await listActivations({}, { via });
    expect(activations.map(({ operation, message }) => [operation, message])).toEqual([
      ["rollback", ""],
      ["publication", "The first"],
      ["start", undefined],
    ]);
  });

  it("tells how many tools are assumed for tasks that do not change, and asks for none of them", async () => {
    const { via } = await apiWorkspace(url(), opening);
    await saved(via, [createTask("one", sound, [unasked])]);
    await published(via);
    await saved(via, [createTask("two", sound)]);
    const next = await opened(via);
    expect(await finished(via, next.reviewId)).toMatchObject({ required: [], notRequired: 1, acknowledged: [] });
  });

  it("asks for another look where what the check goes by changed meanwhile", async () => {
    const { via, viaOf, services } = await apiWorkspace(url(), opening);
    await saved(via, [createTask("one", sound)]);
    const { reviewId } = await opened(via);
    const changed = { state: "unavailable", reason: "context_changed" } as const;
    const reviewing = { ...services.reviewing, checks: { check: () => Promise.resolve(changed) } };
    const refused = await refusalOf(examineReview(reviewId, {}, { via: await viaOf({ reviewing }) }));
    expect(refused).toEqual({ status: 503, code: "unavailable" });
  });

  it("tells what the check found wrong, which nobody can accept", async () => {
    const { via } = await apiWorkspace(url(), opening);
    const { tasks } = await saved(via, [createTask("one", "export default () => 1;\n")]);
    const { reviewId } = await opened(via);
    const outcome = await examineReview(reviewId, {}, { via });
    expect(outcome).toMatchObject({
      state: "unfinished",
      report: { tasks: [{ taskId: there(tasks[0]).taskId, findings: [{ field: "source", line: 1 }] }] },
    });
    await expect(acknowledgeReview(reviewId, { itemIds: [] }, { via })).rejects.toMatchObject({
      status: 409,
      body: { code: "conflict", reason: "unfinished" },
    });
  });

  it("refuses a review of somebody else, and one whose task was saved since", async () => {
    const { via, viaOf } = await apiWorkspace(url(), opening);
    const { tasks } = await saved(via, [createTask("one", sound)]);
    const { reviewId } = await opened(via);
    const other = await viaOf({}, "ben");
    await expect(examineReview(reviewId, {}, { via: other })).rejects.toMatchObject({
      status: 404,
      body: { code: "not_found" },
    });
    const { taskId, versionId } = there(tasks[0]);
    await saved(via, [{ op: "editTask", taskId, description: "Another" }], [{ taskId, versionId }]);
    await expect(examineReview(reviewId, {}, { via })).rejects.toMatchObject({
      status: 409,
      body: { code: "conflict", reason: "edited" },
    });
  });
});
