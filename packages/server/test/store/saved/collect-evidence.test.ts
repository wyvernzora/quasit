import { randomUUID } from "node:crypto";

import { expect, it, vi } from "vitest";

import { admitStart } from "../../../dist/saved/start/admit.js";
import { prepareStart } from "../../../dist/saved/start/prepare.js";
import type { ObjectId } from "../../../src/saved/identity/ids.js";
import { recheckLive } from "../../../src/saved/recheck/accept.js";
import type { PreparedStart } from "../../../src/saved/start/start.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { insertAdmission } from "../../../src/store/saved/admitted/runs.js";
import { collectEvidence, collectSnapshots } from "../../../src/store/saved/collect.js";
import { decisions } from "../../support/durable/decisions.js";
import { createTask } from "../../support/durable/saves.js";
import { askedTest, selectionOf } from "../../support/saved/checking.js";
import { staying } from "../../support/saved/checks.js";
import { raiseAbis, type RecheckWorkspace, recheckWorkspace } from "../../support/saved/rechecking.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const hourMs = 3_600_000;
/** More than a day after evidence of the start has expired. */
const collectedMs = 26 * hourMs;

/** Check this test of the snapshot, as somebody asks for it, and prepare its start. */
async function preparedTest({ recheckingOn, admitting }: RecheckWorkspace, snapshotId: string, root: ObjectId) {
  const scope = askedTest(root);
  const checked = await recheckingOn().checks.check(selectionOf("ann", snapshotId, scope), staying());
  const validationId = checked.state === "checked" ? (checked.validation?.validationId ?? "") : checked.state;
  const start = { ...(scope as Extract<typeof scope, { kind: "test" }>), snapshotId, validationId, actor: "ann" };
  const prepare = () => prepareStart(admitting, randomUUID(), start);
  const preparing = await prepare();
  expect(preparing).toMatchObject({ state: "ready" });
  return { validationId, prepare, run: (preparing as { readonly run: PreparedStart }).run };
}

/** In the transaction of `db`, whose run never gets to the library. */
const admit = (db: Queryable, { admitting }: RecheckWorkspace, run: PreparedStart) => {
  const gates = { prepare: () => ({ release: () => undefined }), isAbsent: () => false };
  return admitStart({ db, enqueue: () => Promise.resolve() }, { ...admitting, gates }, run);
};

const idsIn = async ({ rowsOf }: RecheckWorkspace, sql: string) => (await rowsOf(sql)).map(({ id }) => String(id));

/** Each column of the database that names a piece of evidence. */
const readHolders = `SELECT conrelid::regclass::text AS "table", attname AS "column" FROM pg_constraint
  JOIN pg_attribute ON attrelid = conrelid AND attnum = conkey[1]
  WHERE contype = 'f' AND confrelid = 'quasit_validation'::regclass`;

/** One piece of evidence for each way in which a row can name one, by the tables that do. */
async function heldEvidence(workspace: RecheckWorkspace) {
  const { first, aloneId, promptedId, admitted, rowsOf, pool } = workspace;
  await insertAdmission(pool, {
    ...{ id: "live", digest: "0".repeat(64), selectors: await admitted(), automationId: null, actor: "ann" },
    admittedAt: 1,
  });
  const test = await preparedTest(workspace, first.snapshotId, aloneId);
  await insertAdmission(pool, { ...test.run.admission, admittedAt: 1 });
  const other = await preparedTest(workspace, first.snapshotId, promptedId);
  await pool.query("CREATE TABLE added_later (validation_id text REFERENCES quasit_validation ON DELETE SET NULL)");
  await pool.query("INSERT INTO added_later VALUES ($1)", [other.validationId]);

  await workspace.edit(createTask("reviewed"));
  const { reviewId } = (await workspace.review()).reference;
  const [open] = await rowsOf(`SELECT validation_id FROM quasit_review WHERE id = '${reviewId}'`);
  const [changed] = await rowsOf("SELECT validation_id FROM quasit_activation WHERE cause = 'operation'");

  raiseAbis({ typescript: "typescript-later" });
  await workspace.prepareLive();
  expect(await recheckLive(workspace.recheckingOn(), staying())).toMatchObject({ state: "accepted" });
  const [accepted] = await workspace.accepted();
  return {
    quasit_review: { open: open?.validation_id, published: first.validationId },
    quasit_activation: { published: first.validationId, changed: changed?.validation_id },
    quasit_abi_recheck: { accepted: accepted?.validationId },
    quasit_run_admission: { live: first.validationId, test: test.validationId },
    added_later: { named: other.validationId },
  };
}

withPostgres("the collection of expired evidence", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("leaves all that any row names, and lets the rest go with its snapshot and its versions", async () => {
    const workspace = await recheckWorkspace(url(), opening);
    const held = await heldEvidence(workspace);
    const { rowsOf, bootstrapValidation } = workspace;
    const named: Record<string, unknown[]> = {};
    for (const { table, column } of await rowsOf(readHolders)) {
      named[String(table)] = await idsIn(workspace, `SELECT ${String(column)} AS id FROM ${String(table)}`);
    }
    expect(Object.keys(named).toSorted()).toEqual(Object.keys(held).toSorted());
    const kept = Object.entries(held).flatMap(([table, ids]) =>
      Object.entries(ids).map(([kind, id]) => ({ id: String(id), kind, isNamed: named[table]?.includes(id) })),
    );
    expect(kept.filter(({ isNamed }) => !isNamed)).toEqual([]);

    const { draftId, tasks } = await workspace.edit(createTask("left"));
    await workspace.recheckingOn().checks.check(selectionOf("ann", draftId), staying());
    await workspace.edit({ op: "editTask", taskId: tasks[0]?.taskId, source: "export default () => 2;\n" });
    await workspace.pool.query(`UPDATE quasit_validation SET expires_at = 1 WHERE expires_at IS NOT NULL;
      UPDATE quasit_review SET expires_at = 1 WHERE id IN (SELECT review_id FROM quasit_activation)`);
    const { session, end } = await workspace.collector();
    expect(await collectEvidence(session, 100)).toBe(1);
    expect(await collectSnapshots(session, 100)).toMatchObject({ taskVersions: 1 });
    await end();
    const remaining = await idsIn(workspace, "SELECT id FROM quasit_validation ORDER BY id");
    expect(remaining).toEqual([...new Set([bootstrapValidation, ...kept.map(({ id }) => id)])].toSorted());
    expect(await idsIn(workspace, "SELECT id FROM quasit_snapshot")).not.toContain(draftId);
  });

  it("leaves evidence that expired an hour ago, and refuses the start of a test that waits for it a day later", async () => {
    const workspace = await recheckWorkspace(url(), opening);
    const { validationId, prepare, run } = await preparedTest(workspace, workspace.first.snapshotId, workspace.aloneId);
    const { session, end, isWaitedFor } = await workspace.collector();
    await workspace.setClock(2 * hourMs);
    expect(await collectEvidence(session, 100)).toBe(0);
    await workspace.setClock(collectedMs);
    expect(await collectEvidence(session, 100)).toBe(1);
    const starting = workspace.saving.decide(({ db }) => admit(db, workspace, run));
    await isWaitedFor();
    await end();
    expect(await starting).toEqual({ state: "changed" });
    expect(await idsIn(workspace, "SELECT id FROM quasit_validation")).not.toContain(validationId);
    expect(await prepare()).toMatchObject({ refusals: [{ code: "unknown_check", kind: "check", id: validationId }] });
  });

  it("leaves the evidence of a test that is admitted while it waits", async () => {
    const workspace = await recheckWorkspace(url(), opening);
    const { validationId, run } = await preparedTest(workspace, workspace.first.snapshotId, workspace.aloneId);
    const { session, end, isWaiting } = await workspace.collector();
    const collecting = await workspace.saving.decide(async ({ db }) => {
      expect(await admit(db, workspace, run)).toEqual({ state: "admitted" });
      await workspace.setClock(collectedMs);
      const waiting = collectEvidence(session, 100);
      await isWaiting();
      return { waiting };
    });
    expect(await collecting.waiting).toBe(0);
    await end();
    expect(await idsIn(workspace, "SELECT validation_id AS id FROM quasit_run_admission")).toEqual([validationId]);
  });
});
