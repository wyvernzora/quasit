import { expect, it, onTestFinished, vi } from "vitest";

import { TaskPreparer } from "../../../../dist/saved/prepare/worker/preparer.js";
import type { PreparationRequest } from "../../../../src/saved/prepare/outcome.js";
import type { LinkedTask } from "../../../../src/saved/link/members.js";
import { projectSet } from "../../../../src/saved/link/project.js";
import { decodeTask } from "../../../../src/saved/save/authored.js";
import { decisions } from "../../../support/durable/decisions.js";
import { completed, createTask, type SavedWorkspace } from "../../../support/durable/saves.js";
import { plainContract } from "../../../support/saved/contract.js";
import { preparationWorkspace } from "../../../support/saved/preparations.js";
import { withPostgres } from "../../../support/store/database.js";

// A process that loads the real formats can take seconds to start on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

interface StoredVersion extends Pick<LinkedTask, "id" | "version" | "name" | "authored" | "product"> {
  readonly bytes: Uint8Array;
}

/** Each task of the draft with the digests of what was written, of its product and of what it executes. */
async function identities({ pool }: SavedWorkspace) {
  const { rows } = await pool.query(`SELECT task.task_id AS id, task.id AS version, task.name, task.authored AS bytes,
      task.authored_digest AS authored, outcome.product_digest AS product
    FROM quasit_workspace AS head JOIN quasit_snapshot_task AS member ON member.snapshot_id = head.draft_snapshot
    JOIN quasit_task_version AS task ON task.id = member.version_id
    JOIN quasit_task_outcome AS outcome ON outcome.version_id = task.id`);
  const stored = rows as StoredVersion[];
  const tasks = stored.map(({ bytes, ...task }) => ({ ...task, parts: [], tools: decodeTask(bytes).tools }));
  const projections = projectSet({ tasks, builtins: [], connections: [] });
  return Object.fromEntries(
    projections.map(projection => {
      const { name, version, authored } = projection;
      const product = tasks.find(task => task.name === name)?.product;
      const execution = projection.state === "whole" ? projection.execution : undefined;
      return [name, { version, authored, product, execution }];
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
    const [a, b] = ["a", "b"].map(name => result.tasks.find(task => task.name === name));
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
    expect(prepare.mock.calls.map(([{ name }]) => name).toSorted()).toEqual(["a", "b", "b"]);
  });

  it("keeps a contract that is refused as it was written, until its author repairs it", async () => {
    const workspace = await preparationWorkspace(url(), opening);
    const preparer = new TaskPreparer();
    onTestFinished(() => preparer.close());
    const coordinator = workspace.coordinator(request => preparer.prepare(request));
    const broken = {
      description: [" ", "blank"],
      inputSchemaText: ['{"type":"object","type":"object"}', "repeated_name"],
      outputSchemaText: ['{"type":"object","format":"secret"}', "schema_unsupported"],
      limitsText: ['{"secret":1}', "unknown_limit"],
    } as const;
    const fields = Object.keys(broken) as (keyof typeof broken)[];
    const edits = fields.map(field => ({ ...createTask(field.toLowerCase()), [field]: broken[field][0] }));
    const { result } = completed(await workspace.save({ edits }));
    const answers = async (snapshotId: string) => {
      const selection = await coordinator.prepare({ snapshotId, tasks: "all" });
      const members = selection.state === "selected" ? selection.members : [];
      return new Map(members.map(member => [member.taskId, member.result]));
    };
    const taskOf = (field: string) => result.tasks.find(({ name }) => name === field.toLowerCase());
    const refused = await answers(result.draftId);
    for (const field of fields) {
      const task = taskOf(field);
      const [text, code] = broken[field];
      const answer = refused.get(task?.taskId as never);
      expect(answer, field).toMatchObject({ state: "refused", diagnostic: { subject: { field }, code } });
      expect(JSON.stringify(answer)).not.toContain("secret");
      const sql = "SELECT authored FROM quasit_task_version WHERE id = $1";
      const { rows } = await workspace.pool.query(sql, [task?.versionId]);
      expect(decodeTask((rows as { authored: Buffer }[])[0]?.authored ?? Buffer.of())[field]).toBe(text);
    }
    expect(await workspace.outcomes()).toMatchObject(fields.map(() => ({ digest: null })));

    const repaired = completed(
      await workspace.save({
        versions: result.tasks.map(({ taskId, versionId }) => ({ taskId, versionId })),
        edits: fields.map(field => ({ op: "editTask", taskId: taskOf(field)?.taskId, [field]: plainContract[field] })),
      }),
    );
    expect(repaired.result.diagnostics).toEqual([]);
    const states = [...(await answers(repaired.result.draftId)).values()].map(({ state }) => state);
    expect(states).toEqual(fields.map(() => "prepared"));
  });
});
