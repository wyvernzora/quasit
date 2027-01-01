import { randomUUID } from "node:crypto";

import { expect, it, vi } from "vitest";

import type { RunSelectors, SelectedBinding, SelectedTask } from "../../../dist/durable/admission/selectors.js";
import { emptySettings, encodeSettings } from "../../../dist/saved/activate/settings/form.js";
import { sealed } from "../../../dist/saved/check/run/evidence.js";
import { evidenceCodec } from "../../../dist/saved/check/run/stored-evidence.js";
import { digestOfSubject } from "../../../dist/saved/check/run/subject.js";
import type { Digest, ObjectId } from "../../../dist/saved/identity/ids.js";
import { provenRun } from "../../../dist/saved/read/proof.js";
import { decisions } from "../../support/durable/decisions.js";
import { type AdmittingWorkspace, admittingWorkspace, prompt, source } from "../../support/saved/admitted-runs.js";
import { httpConnection } from "../../support/saved/operating.js";
import { withPostgres } from "../../support/store/database.js";

// A process that loads the real formats can take seconds to start on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const otherDigest = "f".repeat(64) as Digest;
const damaged = (damage: string, selector?: keyof RunSelectors) => ({
  state: "damaged",
  damage,
  ...(selector && { selector }),
});

const testBasis = ({ basis }: RunSelectors) => {
  if (basis.kind !== "test" || !basis.case) {
    throw new Error("Not the selectors of a test with a case");
  }
  return { ...basis, case: basis.case };
};

const withRoot = (selectors: RunSelectors, changed: Partial<SelectedTask>): RunSelectors => {
  const [first, ...others] = selectors.tasks as [SelectedTask, ...SelectedTask[]];
  return { ...selectors, tasks: [{ ...first, ...changed }, ...others] };
};
const withLast = (selectors: RunSelectors, changed: Partial<SelectedTask>): RunSelectors => ({
  ...selectors,
  tasks: selectors.tasks.map((task, index) => (index === 0 ? task : { ...task, ...changed })),
});

/** Put the value into the row, do this, and put back what was there. */
async function whileStored<T>(
  { pool }: AdmittingWorkspace,
  [table, key, column]: readonly [string, string, string],
  [id, value]: readonly [string, unknown],
  work: () => Promise<T>,
) {
  const { rows } = await pool.query(`SELECT ${column} AS was FROM ${table} WHERE ${key} = $1`, [id]);
  const put = `UPDATE ${table} SET ${column} = $2 WHERE ${key} = $1`;
  await pool.query(put, [id, value]);
  try {
    return await work();
  } finally {
    await pool.query(put, [id, (rows as { was: unknown }[])[0]?.was]);
  }
}

withPostgres("the saved versions of a run", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("are those of the sealed selectors, which are refused if any is not what is stored", async () => {
    const workspace = await admittingWorkspace(url(), opening);
    const right = await workspace.testSelectors();
    const basis = testBasis(right);
    const { tasks } = right;
    const [root, prompted] = tasks as [SelectedTask, SelectedTask];
    const [ask, clock, send] = root.bindings as [SelectedBinding, SelectedBinding, SelectedBinding];
    const forged: [string, RunSelectors, ReturnType<typeof damaged>][] = [
      ["a later form", { ...right, form: 2 as 1 }, damaged("selection_mismatch", "form")],
      [
        "settings",
        { ...right, settings: { ...right.settings, digest: "other" } },
        damaged("selection_mismatch", "settings"),
      ],
      [
        "permissions",
        { ...right, basis: { ...basis, permissions: otherDigest } },
        damaged("selection_mismatch", "basis"),
      ],
      ["fixtures", { ...right, basis: { ...basis, fixtures: otherDigest } }, damaged("selection_mismatch", "basis")],
      [
        "a case of other bytes",
        { ...right, basis: { ...basis, case: { ...basis.case, digest: otherDigest } } },
        damaged("selection_mismatch", "basis"),
      ],
      // Its evidence is of a test with the case.
      ["no case", { ...right, basis: { ...basis, case: null } }, damaged("damaged_record")],
      [
        "an activation",
        { ...right, basis: { kind: "live", activationId: "a1" } },
        damaged("selection_mismatch", "basis"),
      ],
      [
        "a snapshot of other members",
        { ...right, snapshot: { ...right.snapshot, membershipDigest: otherDigest } },
        damaged("selection_mismatch", "snapshot"),
      ],
      ["another snapshot", { ...right, snapshot: { ...right.snapshot, id: "s1" } }, damaged("damaged_record")],
      [
        "other evidence",
        { ...right, validation: { ...right.validation, checksum: otherDigest } },
        damaged("selection_mismatch", "validation"),
      ],
      ["evidence that is gone", { ...right, validation: { ...right.validation, id: "v1" } }, damaged("damaged_record")],
      ["another root", { ...right, root: prompted.id }, damaged("damaged_record")],
      [
        "a version",
        withRoot(right, { version: workspace.versionOf("unrelated") as never }),
        damaged("selection_mismatch", "tasks"),
      ],
      ["a name", withRoot(right, { name: "renamed" }), damaged("selection_mismatch", "tasks")],
      ["an ABI", withRoot(right, { abi: "typescript-0" }), damaged("selection_mismatch", "tasks")],
      ["a source", withRoot(right, { authored: otherDigest }), damaged("selection_mismatch", "tasks")],
      ["a prompt", withLast(right, { product: otherDigest }), damaged("selection_mismatch", "tasks")],
      [
        "a target",
        withRoot(right, { bindings: [{ ...ask, target: { kind: "task", id: workspace.unrelated } }, clock, send] }),
        damaged("selection_mismatch", "tasks"),
      ],
      [
        "a task by another name",
        withRoot(right, { bindings: [{ ...ask, name: "renamed" }, clock, send] }),
        damaged("selection_mismatch", "tasks"),
      ],
      [
        "a connection by another name",
        withRoot(right, { bindings: [ask, clock, { ...send, name: "evil/send" }] }),
        damaged("selection_mismatch", "tasks"),
      ],
      [
        "a built-in tool by another name",
        withRoot(right, { bindings: [ask, { ...clock, name: "time/then" }, send] }),
        damaged("selection_mismatch", "tasks"),
      ],
      [
        "the order of bindings",
        withRoot(right, { bindings: [send, ask, clock] }),
        damaged("selection_mismatch", "tasks"),
      ],
      ["a task too few", { ...right, tasks: [root] }, damaged("selection_mismatch", "tasks")],
      ["the order of tasks", { ...right, tasks: [prompted, root] }, damaged("selection_mismatch", "tasks")],
      [
        "a task that it does not reach",
        { ...right, tasks: [...tasks, { ...prompted, id: workspace.unrelated }] },
        damaged("selection_mismatch", "tasks"),
      ],
    ];
    for (const [name, selectors, answer] of forged) {
      expect(await workspace.forgedSource(selectors), name).toEqual(answer);
    }
    const { id } = await workspace.admit(right);
    expect(await workspace.source(id)).toMatchObject({ state: "proven" });
  });

  it("are not shown if the selectors beside the run are not those that are sealed", async () => {
    const workspace = await admittingWorkspace(url(), opening);
    const right = await workspace.testSelectors();
    const { id } = await workspace.admit(right);
    const [root] = right.tasks as [SelectedTask];
    const unavailable = { state: "unavailable" };
    const swapped: [RunSelectors, object][] = [
      [
        withRoot(right, { bindings: root.bindings.map(binding => ({ ...binding, allowed: true })) }),
        damaged("selector_mismatch", "tasks"),
      ],
      [withLast(right, { product: otherDigest }), damaged("selector_mismatch", "tasks")],
      // Not what the columns beside them say, or in no form that an admission has.
      [{ ...right, origin: "trigger" }, unavailable],
      [{ ...right, basis: { ...testBasis(right), case: null } }, unavailable],
      [{ ...right, later: 1 } as RunSelectors, unavailable],
    ];
    workspace.statements.length = 0;
    for (const [selectors, answer] of swapped) {
      const stored = [id, Buffer.from(JSON.stringify(selectors))] as const;
      const found = await whileStored(workspace, ["quasit_run_admission", "run_id", "selectors"], stored, () =>
        workspace.source(id),
      );
      expect(found).toEqual(answer);
    }
    // Nothing of the versions was asked for.
    expect(workspace.statements).toEqual([]);
    expect(await workspace.source(id)).toMatchObject({ state: "proven" });
  });

  it("are refused if a row of the members, the case, the prompt or a product was changed since", async () => {
    const workspace = await admittingWorkspace(url(), opening);
    const selectors = await workspace.testSelectors();
    const { id } = await workspace.admit(selectors);
    const { version } = testBasis(selectors).case;
    const prompted = workspace.versionOf("prompted");
    const bytes = Buffer.from("other");
    const read = () => workspace.source(id);
    const cases = ["quasit_case_version", "id", "authored"] as const;
    expect(await whileStored(workspace, cases, [version, bytes], read)).toEqual(damaged("damaged_record"));
    // The other case of the root, whole, in the place of the one that was selected.
    const [other] = await workspace.rowsOf(`SELECT id, authored FROM quasit_case_version WHERE id <> '${version}'`);
    expect(await whileStored(workspace, cases, [version, other?.authored], read)).toEqual(damaged("damaged_record"));
    // The run has nothing of that one, but the snapshot is another with it.
    const digests = ["quasit_case_version", "id", "digest"] as const;
    expect(await whileStored(workspace, digests, [String(other?.id), otherDigest], read)).toEqual(
      damaged("selection_mismatch", "snapshot"),
    );
    const tasks = ["quasit_task_version", "id", "authored"] as const;
    expect(await whileStored(workspace, tasks, [prompted, bytes], read)).toEqual(damaged("damaged_record"));
    const products = ["quasit_task_outcome", "version_id", "product"] as const;
    expect(await whileStored(workspace, products, [prompted, bytes], read)).toEqual(damaged("damaged_record"));
    expect(await read()).toMatchObject({ state: "proven" });

    // Also if the one that changed is of a task that the run does not reach.
    const { taskId, versionId } = { taskId: workspace.unrelated, versionId: workspace.versionOf("unrelated") };
    const rename = { op: "renameTask", taskId, name: "moved" };
    const { result } = await workspace.server.save({ versions: [{ taskId, versionId }], edits: [rename] });
    const moved = result.tasks.find(({ name }) => name === "moved")?.versionId;
    await workspace.pool.query(
      "UPDATE quasit_snapshot_task SET version_id = $3, name = 'moved' WHERE snapshot_id = $1 AND task_id = $2",
      [workspace.snapshotId, taskId, moved],
    );
    expect(await read()).toEqual(damaged("selection_mismatch", "snapshot"));
  });

  it("are read of the tasks that the run reaches alone, the prompt that it calls among them", async () => {
    const workspace = await admittingWorkspace(url(), opening);
    const selectors = await workspace.testSelectors();
    const { id } = await workspace.admit(selectors);
    expect(await workspace.source(id, workspace.prompted)).toMatchObject({
      state: "proven",
      task: { written: { name: "prompted", source: prompt, options: '{"model":"a/b"}' } },
    });
    const asked = JSON.stringify(workspace.statements);
    expect(asked).toContain(workspace.versionOf("prompted"));
    expect(asked).not.toContain(workspace.versionOf("unrelated"));
    workspace.listWorkflows.mockClear();
    expect(await workspace.source(id, workspace.unrelated)).toEqual({ state: "refused" });
    expect(workspace.listWorkflows).not.toHaveBeenCalled();
  });

  it("are shown of a live run once its evidence has expired and something else is live", async () => {
    const workspace = await admittingWorkspace(url(), opening);
    const fresh = await workspace.liveSelectors();
    const { rows } = await workspace.pool.query("SELECT evidence FROM quasit_validation WHERE id = $1", [
      fresh.validation.id,
    ]);
    const [{ evidence: stored }] = rows as [{ evidence: Uint8Array }];
    const { checksum, ...evidence } = evidenceCodec.decode(stored);
    expect(checksum).toBe(fresh.validation.checksum);
    const expired = sealed({ ...evidence, checkedAt: 1, expiresAt: 2 });
    await workspace.pool.query("UPDATE quasit_validation SET evidence = $2, expires_at = 2 WHERE id = $1", [
      ...[fresh.validation.id, evidenceCodec.encode(expired)],
    ]);
    // The connection has been renamed since the check.
    const [ask, clock, send] = fresh.tasks[0]?.bindings as [SelectedBinding, SelectedBinding, SelectedBinding];
    const renamed = withRoot(fresh, { bindings: [ask, clock, { ...send, name: "post/send" }] });
    const selectors = { ...renamed, validation: { ...fresh.validation, checksum: expired.checksum } };
    const { id } = await workspace.admit(selectors);
    const changedSettings = encodeSettings({ ...emptySettings, connections: [httpConnection("c1")] });
    await workspace.pool.query("INSERT INTO quasit_settings_version VALUES ('s2', $1, $2)", [
      ...[changedSettings.bytes, changedSettings.digest],
    ]);
    await workspace.pool.query(`INSERT INTO quasit_validation VALUES ('v2', $1, 's2', 'operation', '')`, [
      fresh.snapshot.id,
    ]);
    await workspace.pool.query(
      `INSERT INTO quasit_activation (id, predecessor, snapshot_id, settings_id, validation_id, cause, actor)
        SELECT 'a2', max(seq), $1, 's2', 'v2', 'operation', 'operator' FROM quasit_activation`,
      [fresh.snapshot.id],
    );
    await workspace.pool.query("UPDATE quasit_workspace SET live_activation = 'a2'");
    const original = { taskId: workspace.root, versionId: workspace.versionOf("root") };
    const edit = { op: "renameTask", taskId: workspace.root, name: "renamed" };
    await workspace.server.save({ versions: [original], edits: [edit] });
    await workspace.publish();
    expect(await workspace.source(id)).toMatchObject({
      state: "proven",
      task: { selected: { name: "root" }, written: { source } },
      case: null,
    });
    const [live] = await workspace.rowsOf("SELECT live_activation AS id FROM quasit_workspace");
    // The settings were changed since the publication, and the run is of that activation.
    const settings = { id: "s2", digest: changedSettings.digest };
    const changed = await workspace.admit({ ...selectors, settings, basis: { kind: "live", activationId: "a2" } });
    expect(await workspace.source(changed.id)).toMatchObject({ state: "proven" });
    // One that there never was, none, the one that is live now, which is of other versions, and one of other settings.
    for (const activationId of [randomUUID(), null, String(live?.id), "a2"]) {
      const basis = { kind: "live", activationId } as RunSelectors["basis"];
      const answer = await workspace.forgedSource({ ...selectors, basis });
      expect(answer, String(activationId)).toEqual(damaged("selection_mismatch", "basis"));
    }
    // Another check of all of the same tasks, by which nobody made them live.
    const subject = { ...expired.subject, attemptId: "v3" };
    const unused = sealed({ ...expired, subject, subjectDigest: digestOfSubject(subject) });
    await workspace.pool.query(
      `INSERT INTO quasit_validation SELECT 'v3', snapshot_id, settings_id, scope, $2, expires_at
        FROM quasit_validation WHERE id = $1`,
      [fresh.validation.id, evidenceCodec.encode(unused)],
    );
    const otherCheck = await workspace.admit({ ...selectors, validation: { id: "v3", checksum: unused.checksum } });
    expect(await workspace.source(otherCheck.id)).toEqual(damaged("selection_mismatch", "validation"));
    const wrongTool = withRoot(selectors, { bindings: [ask, clock, { ...send, name: "mail/read" }] });
    await expect(provenRun(workspace.db, wrongTool)).rejects.toMatchObject({ selector: "tasks" });
    const nameless = withRoot(selectors, { bindings: [ask, clock, { ...send, name: "" }] });
    await expect(provenRun(workspace.db, nameless)).rejects.toMatchObject({ selector: "tasks" });
    const forbidden = withRoot(selectors, { bindings: [ask, clock, { ...send, allowed: false }] });
    await expect(provenRun(workspace.db, forbidden)).rejects.toMatchObject({ selector: "tasks" });
    const toolTooFew = withRoot(selectors, { bindings: [ask, clock] });
    await expect(provenRun(workspace.db, toolTooFew)).rejects.toMatchObject({ selector: "tasks" });
    const settled = { ...selectors, settings: { ...selectors.settings, more: 1 } };
    await expect(provenRun(workspace.db, settled)).rejects.toMatchObject({ selector: "settings" });
    const otherBytes = { ...selectors, settings: { ...selectors.settings, digest: changedSettings.digest } };
    await expect(provenRun(workspace.db, otherBytes)).rejects.toMatchObject({ selector: "settings" });
    const basis = { ...selectors.basis, more: 1 };
    await expect(provenRun(workspace.db, { ...selectors, basis })).rejects.toMatchObject({ selector: "basis" });
    const rootless = { ...selectors, root: "t1" as ObjectId, tasks: [] };
    await expect(provenRun(workspace.db, rootless)).rejects.toMatchObject({ selector: "root" });
  });
});
