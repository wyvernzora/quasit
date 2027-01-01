import { expect, it } from "vitest";

import type { Sender } from "@quasit/api";
import {
  acknowledgeReview,
  examineReview,
  openReview,
  readWorkspace,
  saveDraft,
  type SaveRequest,
} from "@quasit/api/internal";

import { decisions } from "../../support/durable/decisions.js";
import { createTask } from "../../support/durable/saves.js";
import { apiWorkspace, refusalOf, there } from "../../support/saved/api.js";
import { withPostgres } from "../../support/store/database.js";

/** A tool of the one connection that there is. Its server cannot be asked, so its author pins what it takes. */
const unasked = {
  ...{ alias: "send", select: "mail/send" },
  expected: { input: { type: "object" }, output: { type: "object" } },
};

const sound = "export default () => ({});\n";

/** The ID for a command that is sent now. */
async function commandId(via: Sender, nonce: string) {
  return `${(await readWorkspace({ via })).requestWindow}.${nonce}`;
}

/** Save these edits, by an author who has just read. */
async function saved(via: Sender, edits: readonly object[], versions: readonly object[] = []) {
  const { heads, requestWindow } = await readWorkspace({ via });
  const { installationId, restoreEpoch, draftSeq, codeSeq } = heads;
  const seen = { installationId, restoreEpoch, draftSeq, codeSeq, versions, reads: [], absentNames: [] };
  const outcome = await saveDraft({ ...seen, requestId: `${requestWindow}.s`, edits } as unknown as SaveRequest, {
    via,
  });
  if (outcome.state !== "completed") {
    throw new Error("The save is pending");
  }
  return outcome.result;
}

async function opened(via: Sender, nonce = "r") {
  const requestId = await commandId(via, nonce);
  const outcome = await openReview({ requestId, operation: "publication", caseIds: [] }, { via });
  if (outcome.state !== "completed") {
    throw new Error("The review is pending");
  }
  return outcome.result;
}

async function finished(via: Sender, reviewId: string) {
  const outcome = await examineReview(reviewId, {}, { via });
  if (outcome.state !== "finished") {
    throw new Error("Not finished: " + JSON.stringify(outcome));
  }
  return outcome.view;
}

withPostgres("the reviews of the saved workspace", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("shows what a publication would change and what has to be accepted for it", async () => {
    const { via } = await apiWorkspace(url(), opening);
    const { draftId, tasks } = await saved(via, [createTask("one", sound, [unasked])]);
    const review = await opened(via);
    const view = await finished(via, review.reviewId);
    const { taskId, versionId } = there(tasks[0]);
    expect(view).toMatchObject({
      review: { reviewId: review.reviewId, snapshotId: draftId, draftSeq: "1", targetId: null },
      changes: { tasks: [{ taskId, before: null, after: { versionId, name: "one" }, fields: [] }], cases: [] },
      required: [{ taskId, alias: "send", connectionId: "c1", tool: "send", basis: "pinned" }],
      acknowledged: [],
    });
    const itemIds = view.required.map(({ itemId }) => itemId);
    const accepted = { state: "acknowledged", acknowledged: itemIds };
    expect(await acknowledgeReview(review.reviewId, { itemIds }, { via })).toEqual(accepted);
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

  it.each([
    { name: "a review whose task was saved since", status: 409, body: { code: "conflict", reason: "edited" } },
    { name: "a review of somebody else", status: 404, body: { code: "not_found" } },
    { name: "an item that nobody knows", status: 422, body: { code: "rejected", reason: "unknown_item" } },
  ])("refuses $name", async ({ name, ...refused }) => {
    const { via, viaOf } = await apiWorkspace(url(), opening);
    const { tasks } = await saved(via, [createTask("one", sound)]);
    const { reviewId } = await opened(via);
    const { taskId, versionId } = there(tasks[0]);
    const sent = {
      "a review whose task was saved since": async () => {
        await saved(via, [{ op: "editTask", taskId, description: "Another" }], [{ taskId, versionId }]);
        return examineReview(reviewId, {}, { via });
      },
      "a review of somebody else": async () => examineReview(reviewId, {}, { via: await viaOf({ principal: "ben" }) }),
      "an item that nobody knows": async () => {
        await finished(via, reviewId);
        return acknowledgeReview(reviewId, { itemIds: ["nobody"] }, { via });
      },
    }[name];
    await expect(there(sent)()).rejects.toMatchObject(refused);
  });
});
