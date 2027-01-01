import { expect, it } from "vitest";

import { comparedMembers, reviewedChanges, reviewReads } from "../../../src/saved/review/changes.js";
import { decisions } from "../../support/durable/decisions.js";
import { createTask, createTasks } from "../../support/durable/saves.js";
import { createCase, opened, reviewWorkspace } from "../../support/saved/reviewing.js";
import { withPostgres } from "../../support/store/database.js";

withPostgres("what a review shows", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  async function published() {
    const workspace = await reviewWorkspace(url(), opening);
    const tasks = await createTasks(workspace, ["edited", "renamed", "removed", "owner", "other"]);
    const idOf = (name: string) => tasks[name]?.taskId ?? "";
    const caller = createTask("caller", undefined, [{ alias: "callee", select: "edited" }]);
    const cases = [
      createCase(idOf("edited"), "first"),
      createCase(idOf("owner"), "moved"),
      createCase(idOf("other"), "same"),
    ];
    const result = await workspace.edit(caller, ...cases);
    await workspace.publish();
    return { workspace, idOf, callerId: result.tasks[0]?.taskId ?? "", cases: result.cases };
  }

  it("is every member that differs, by its fields, with the callers of these tasks", async () => {
    const { workspace, idOf, callerId, cases } = await published();
    const [first, moved, same] = cases.map(({ caseId }) => caseId);
    const result = await workspace.edit(
      { op: "editTask", taskId: idOf("edited"), source: "export default () => 2;\n", description: "another" },
      { op: "renameTask", taskId: idOf("renamed"), name: "newname" },
      { op: "deleteTask", taskId: idOf("removed"), cases: [], confirm: true },
      { op: "moveCase", caseId: moved, taskId: idOf("other") },
      createTask("added"),
    );
    const { snapshotId, liveId } = opened(await workspace.open());
    const selection = { snapshotId, liveId, contextId: "", actor: "ann" };
    const compared = await comparedMembers(workspace.reviewing, selection);
    if (!compared) {
      throw new Error("It may not be seen");
    }
    const shown = await reviewedChanges(workspace.reviewing.reads, compared, []);
    const added = result.tasks.find(({ name }) => name === "added")?.taskId;

    expect(Object.fromEntries(shown.tasks.map(({ taskId, ...task }) => [taskId, task]))).toMatchObject({
      [idOf("edited")]: { fields: ["source", "description"] },
      [idOf("renamed")]: { before: { name: "renamed" }, after: { name: "newname" }, fields: ["name"] },
      [idOf("removed")]: { after: null, fields: [] },
      [added ?? ""]: { before: null, fields: [] },
    });
    expect(shown.tasks).toHaveLength(4);
    expect(shown.cases).toMatchObject([
      { caseId: moved, before: { taskId: idOf("owner") }, after: { taskId: idOf("other") }, fields: ["taskId"] },
    ]);
    expect(shown.callers).toEqual([callerId]);
    expect(shown.unselected).toEqual([first]);

    const reads = reviewReads(shown, compared, [same ?? ""]);
    expect(reads).toContainEqual(["task", idOf("owner")]);
    expect(reads).toContainEqual(["case inventory", idOf("other")]);
    expect(reads).toContainEqual(["task", callerId]);
    expect(reads).not.toContainEqual(["case inventory", callerId]);
  });

  it.each([
    ["its keys in another order", { a: 1, b: 2 }, { b: 2, a: 1 }],
    ["another sign of a zero", { a: 0 }, { a: -0 }],
  ])("is a tool whose fixed input has %s, which its task can tell", async (_, live, edited) => {
    const { workspace, callerId } = await published();
    const fixing = (input: object) => ({
      ...{ op: "editTask", taskId: callerId },
      tools: [{ alias: "callee", select: "edited", with: input }],
    });
    await workspace.edit(fixing(live));
    await workspace.publish();
    await workspace.edit(fixing(edited));
    const { snapshotId, liveId } = opened(await workspace.open());
    const compared = await comparedMembers(workspace.reviewing, { snapshotId, liveId, contextId: "", actor: "ann" });
    const shown = compared && (await reviewedChanges(workspace.reviewing.reads, compared, []));
    expect(shown?.tasks).toMatchObject([{ taskId: callerId, fields: ["tools"] }]);
  });

  it("is nothing to an actor who may not have it checked", async () => {
    const { workspace } = await published();
    await workspace.edit(createTask("new"));
    const { snapshotId, liveId } = opened(await workspace.open());
    workspace.allowed.delete("ann");
    const selection = { snapshotId, liveId, contextId: "", actor: "ann" };
    expect(await comparedMembers(workspace.reviewing, selection)).toBeUndefined();
  });
});
