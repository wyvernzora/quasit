import { expect, it } from "vitest";

import { finishCommand, startCommand } from "../../../src/store/saved/receipts/store.js";
import { encodePublication, type PublicationResult } from "../../../src/saved/publish/result.js";
import { decisions } from "../../support/durable/decisions.js";
import { createTask, createTasks } from "../../support/durable/saves.js";
import { collected } from "../../support/saved/checking.js";
import {
  createCase,
  opened,
  prepareOtherwise,
  type ReviewWorkspace,
  reviewWorkspace,
} from "../../support/saved/reviewing.js";
import { key } from "../../support/saved/saving.js";
import { withPostgres } from "../../support/store/database.js";

const source = "export default () => 2;\n";

withPostgres("selecting what was reviewed", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** Tasks that are live, of which the draft edits one, renames one and edits the case of a third. */
  async function changed() {
    const workspace = await reviewWorkspace(url(), opening);
    const tasks = await createTasks(workspace, ["edited", "renamed", "owner", "other"]);
    const idOf = (name: string) => tasks[name]?.taskId ?? "";
    const caller = createTask("caller", undefined, [{ alias: "callee", select: "edited" }]);
    const saved = await workspace.edit(caller, createCase(idOf("owner"), "one"));
    await workspace.publish();
    const live = { activationId: await workspace.liveId(), snapshotId: saved.draftId };
    await workspace.edit(
      { op: "editTask", taskId: idOf("edited"), source },
      { op: "renameTask", taskId: idOf("renamed"), name: "fresh" },
      { op: "editCase", caseId: saved.cases[0]?.caseId, inputText: '{"a":1}' },
    );
    return { workspace, idOf, live, callerId: saved.tasks[0]?.taskId ?? "" };
  }

  type Changed = Awaited<ReturnType<typeof changed>>;

  const selected = async (workspace: ReviewWorkspace, { reviewId }: { readonly reviewId: string }) =>
    workspace.select(await workspace.publicationCommand({ reviewId }));

  it("is the candidate alone, whatever unrelated things were saved since", async () => {
    const { workspace, idOf, callerId } = await changed();
    const { review } = await workspace.finished();
    const broken = await workspace.edit(createTask("broken", "broken"), createCase(callerId, "new"));
    await workspace.edit({ op: "editTask", taskId: idOf("other"), source: "broken" });
    expect(await collected(workspace, review.snapshotId)).toBe(false);
    expect(await collected(workspace, broken.draftId)).toBe(true);

    const selection = await selected(workspace, review);
    expect(selection).toMatchObject({
      ...{ state: "ready", heads: { draftSeq: BigInt(review.draftSeq ?? 0) + 2n } },
      review: { snapshotId: review.snapshotId, settingsId: workspace.context().settings.id },
    });
  });

  const edit = (taskId: string, text: string) => ({ op: "editTask", taskId, source: text });

  it.for<[what: string, reason: string, change: (given: Changed) => unknown]>([
    [
      "an edit that is undone again",
      "edited",
      async ({ workspace, idOf }) => {
        await workspace.edit(edit(idOf("edited"), "other"));
        await workspace.edit(edit(idOf("edited"), source));
      },
    ],
    ["an edit of the owner of a case", "edited", ({ workspace, idOf }) => workspace.edit(edit(idOf("owner"), source))],
    ["a case of a changed task", "edited", ({ workspace, idOf }) => workspace.edit(createCase(idOf("edited"), "new"))],
    ["an edit of a caller", "edited", ({ workspace, callerId }) => workspace.edit(edit(callerId, source))],
    ["another task under an old name", "edited", ({ workspace }) => workspace.edit(createTask("renamed"))],
    [
      "another whole draft",
      "replaced",
      async ({ workspace, live }) => {
        const [head] = await workspace.rowsOf("SELECT draft_snapshot FROM quasit_workspace");
        const draft = { draftId: head?.draft_snapshot, liveId: live.activationId };
        await workspace.edit({ op: "discardDraft", ...draft, confirm: true });
      },
    ],
    ["other code that is live", "live", ({ workspace }) => workspace.publish()],
    [
      "another way to prepare tasks",
      "validation",
      () => {
        prepareOtherwise();
      },
    ],
  ])("is refused after %s", async ([, reason, change]) => {
    const given = await changed();
    const { review } = await given.workspace.finished();
    await change(given);
    expect(await selected(given.workspace, review)).toMatchObject({ state: "conflict", reason });
    expect(await given.workspace.examine(review.reviewId)).toEqual({ state: "conflict", reason });
  });

  it("is refused to anyone else, before it is finished, and once it has expired behind the lock", async () => {
    const { workspace } = await changed();
    const { reviewId } = opened(await workspace.open());
    // The window of the command closes after the review.
    await workspace.setClock(1_000);
    const command = await workspace.publicationCommand({ reviewId });
    expect(await workspace.select(command)).toMatchObject({ state: "refused", reason: "unfinished" });
    await workspace.examine(reviewId);
    const byOther = await workspace.publicationCommand({ reviewId }, "ben");
    expect(await workspace.select(byOther)).toMatchObject({ state: "refused", reason: "not_found" });

    const holder = await workspace.collector();
    await holder.lock();
    const selecting = workspace.select(command);
    await holder.isWaitedFor();
    await workspace.setClock(3_600_000);
    await holder.end();
    expect(await selecting).toMatchObject({ state: "refused", reason: "not_found" });
  });

  it("goes back to exactly the activation that was reviewed, whatever is saved", async () => {
    const { workspace, idOf, live } = await changed();
    await workspace.publish();
    const { review } = await workspace.finished({ operation: "rollback", targetId: live.activationId });
    expect(review).toMatchObject({ snapshotId: live.snapshotId, draftSeq: null, targetId: live.activationId });
    await workspace.edit(edit(idOf("edited"), "broken"));
    const commandOf = (targetId: string) =>
      workspace.publicationCommand({ operation: "rollback", reviewId: review.reviewId, targetId });
    const back = await workspace.select(await commandOf(live.activationId));
    expect(back).toMatchObject({ state: "ready", review: { snapshotId: live.snapshotId } });
    const other = await workspace.select(await commandOf(review.liveId));
    expect(other).toMatchObject({ state: "conflict", reason: "target" });
    expect(await selected(workspace, review)).toMatchObject({ state: "conflict", reason: "operation" });
  });

  it("answers a command that was carried out by its receipt, before anything that it changed itself", async () => {
    const { workspace } = await changed();
    const { review } = await workspace.finished();
    const command = await workspace.publicationCommand({ reviewId: review.reviewId });
    const result: PublicationResult = {
      ...{ operation: "publication", reviewId: review.reviewId, activationId: "a9", activation: "9" },
      ...{ predecessorId: review.liveId, snapshotId: review.snapshotId, settingsId: review.settingsId },
      ...{ validationId: "v9", codeSeq: "2", activatedAt: 1 },
    };
    const ready = await workspace.select(command);
    if (ready.state !== "ready") {
      throw new Error("Not ready: " + ready.state);
    }
    await workspace.reviewing.decide(async ({ db }) => {
      await startCommand(db, key, ready.receipt);
      await finishCommand(db, ready.receipt, encodePublication(result));
    });
    await workspace.publish();
    await workspace.setClock(3_600_000);
    expect(await workspace.select(command)).toMatchObject({ state: "completed", result });
    workspace.publishers.delete("ann");
    expect(await workspace.select(command)).toMatchObject({ state: "refused", reason: "unauthorized" });
  });
});
