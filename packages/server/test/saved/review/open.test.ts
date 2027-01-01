import { expect, it, vi } from "vitest";

import { openReview } from "../../../src/saved/review/open.js";
import { contextIdOf } from "../../../src/saved/check/context.js";
import { decisions } from "../../support/durable/decisions.js";
import { completed, createTask } from "../../support/durable/saves.js";
import { collected } from "../../support/saved/checking.js";
import { opened, reviewWorkspace } from "../../support/saved/reviewing.js";
import { withPostgres } from "../../support/store/database.js";

const hourMs = 3_600_000;

withPostgres("opening a review", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("freezes the draft as it is, and holds it until the review is over", async () => {
    const workspace = await reviewWorkspace(url(), opening);
    const { result: saved } = completed(await workspace.save({ edits: [createTask("a")] }));
    const command = await workspace.reviewCommand();
    const first = await openReview(workspace.reviewing, command);
    completed(await workspace.save({ edits: [createTask("b")] }));
    completed(await workspace.save({ edits: [createTask("c")] }));

    expect(opened(first)).toMatchObject({ snapshotId: saved.draftId, draftSeq: "1", liveId: await workspace.liveId() });
    expect(await openReview(workspace.reviewing, command)).toMatchObject({ result: opened(first), isOpen: true });
    expect(await workspace.reviews()).toMatchObject([
      { actor: "ann", draft_seq: "1", context_id: contextIdOf(workspace.context()), basis: null },
    ]);
    expect(await collected(workspace, saved.draftId)).toBe(false);

    await workspace.setClock(hourMs);
    expect(await openReview(workspace.reviewing, command)).toMatchObject({ result: opened(first), isOpen: false });
    opened(await workspace.open());
    expect(await workspace.reviews()).toMatchObject([{ draft_seq: "3" }]);
    expect(await collected(workspace, saved.draftId)).toBe(true);
  });

  it("opens none of what nobody can review", async () => {
    const workspace = await reviewWorkspace(url(), opening);
    const unchanged = await workspace.open();
    completed(await workspace.save({ edits: [createTask("a")] }));
    completed(await workspace.save({ edits: [createTask("b")] }));
    workspace.publishers.delete("ben");

    expect(unchanged).toMatchObject({ state: "refused", reason: "nothing_changed" });
    expect(await workspace.open({ draftSeq: "1" })).toMatchObject({ state: "conflict", heads: { draftSeq: 2n } });
    expect(await workspace.open({ caseIds: ["two"] })).toMatchObject({ state: "refused", reason: "unknown_case" });
    const nowhere = { operation: "rollback", targetId: "a0" };
    expect(await workspace.open(nowhere)).toMatchObject({ state: "refused", reason: "unknown_target" });
    expect(await workspace.open({}, "ben")).toMatchObject({ state: "refused", reason: "unauthorized" });
    expect(await workspace.reviews()).toEqual([]);
  });

  it("is refused when the window of the command closes while it is decided", async () => {
    const workspace = await reviewWorkspace(url(), opening);
    completed(await workspace.save({ edits: [createTask("a")] }));
    const command = await workspace.reviewCommand();
    vi.spyOn(workspace.rules, "contextOf").mockImplementationOnce(async () => {
      await workspace.setClock(2 * hourMs);
      return workspace.context();
    });
    expect(await openReview(workspace.reviewing, command)).toMatchObject({ state: "refused", reason: "expired" });
    expect(await workspace.reviews()).toEqual([]);
  });

  it("refuses a context whose settings are not those that are live", async () => {
    const workspace = await reviewWorkspace(url(), opening);
    completed(await workspace.save({ edits: [createTask("a")] }));
    workspace.setContext({ settings: { ...workspace.context().settings, digest: "0".repeat(64) } });
    await expect(workspace.open()).rejects.toThrow("The context of a review is not of the settings that are live");
  });
});
