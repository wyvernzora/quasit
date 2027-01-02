import { expect, it, onTestFinished, vi } from "vitest";

import { TaskPreparer } from "../../../../dist/saved/prepare/worker/preparer.js";
import type { PreparationRequest } from "../../../../src/saved/prepare/outcome.js";
import type { LinkedTask } from "../../../../src/saved/link/members.js";
import { projectSet } from "../../../../src/saved/link/project.js";
import { decodeTask } from "../../../../src/saved/save/authored.js";
import { decisions } from "../../../support/durable/decisions.js";
import { completed, createTask, type SavedWorkspace } from "../../../support/durable/saves.js";
import { nameOfTask, taskIdOf } from "../../../support/saved/by-name.js";
import { preparationWorkspace } from "../../../support/saved/preparations.js";
import { withPostgres } from "../../../support/store/database.js";

// A process that loads the real formats can take seconds to start on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

interface StoredVersion extends Pick<LinkedTask, "id" | "version" | "authored" | "product"> {
  readonly bytes: Uint8Array;
}

/** Each task of the draft with the digests of what was written, of its product and of what it executes. */
async function identities({ pool }: SavedWorkspace) {
  const { rows } = await pool.query(`SELECT task.task_id AS id, task.id AS version, task.authored AS bytes,
      task.authored_digest AS authored, outcome.product_digest AS product
    FROM quasit_workspace AS head JOIN quasit_snapshot_task AS member ON member.snapshot_id = head.draft_snapshot
    JOIN quasit_task_version AS task ON task.id = member.version_id
    JOIN quasit_task_outcome AS outcome ON outcome.version_id = task.id`);
  const stored = rows as StoredVersion[];
  const tasks = stored.map(({ bytes, ...task }) => ({ ...task, parts: [], tools: decodeTask(bytes).tools }));
  const projections = projectSet({ tasks, builtins: [], connections: [] });
  return Object.fromEntries(
    projections.map(projection => {
      const { id, version, authored } = projection;
      const { product } = tasks.find(task => task.id === id) ?? {};
      const execution = projection.state === "whole" ? projection.execution : undefined;
      return [nameOfTask(id), { version, authored, product, execution }];
    }),
  );
}

withPostgres("the contract of a stored task that its author changes", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("gives the called task new identities and its caller none, and asks for a check of both", async () => {
    const workspace = await preparationWorkspace(url(), opening);
    const preparer = new TaskPreparer();
    onTestFinished(() => preparer.close());
    const prepare = vi.fn((request: PreparationRequest) => preparer.prepare(request));
    const coordinator = workspace.coordinator(prepare);
    const calling = createTask("a", "export default () => ({});\n", [{ alias: "callee", select: "b" }]);
    const { result } = completed(await workspace.save({ edits: [calling, createTask("b")] }));
    const [a, b] = ["a", "b"].map(name => result.tasks.find(({ taskId }) => taskId === taskIdOf(name)));
    await coordinator.prepare({ snapshotId: result.draftId, tasks: "all" });
    const before = await identities(workspace);
    await workspace.pool.query("DELETE FROM quasit_draft_check");

    const outputSchemaText = '{"type":"object","required":["done"],"properties":{"done":{"type":"boolean"}}}';
    const saved = completed(
      await workspace.save({
        versions: [{ taskId: b?.taskId, versionId: b?.versionId }],
        edits: [{ op: "editTask", taskId: b?.taskId, outputSchemaText }],
      }),
    );
    expect(saved.check?.scope.coverage).toEqual({ changed: [b?.taskId], callers: [a?.taskId] });
    await coordinator.prepare({ snapshotId: saved.result.draftId, tasks: "all" });
    const after = await identities(workspace);
    expect(after.a).toEqual(before.a);
    for (const identity of ["version", "authored", "product", "execution"] as const) {
      expect(after.b?.[identity], identity).toMatch(/^[0-9a-f]{64}$/);
      expect(after.b?.[identity], identity).not.toBe(before.b?.[identity]);
    }
    expect(prepare.mock.calls.map(([{ taskId }]) => nameOfTask(taskId)).toSorted()).toEqual(["a", "b", "b"]);
  });
});
