import { randomUUID } from "node:crypto";

import { expect, onTestFinished, vi } from "vitest";

import { signedZero } from "../../../src/durable/encode-json.js";
import { emptySettingsDigest } from "../../../src/saved/activate/settings/form.js";
import type { SaveRequest } from "../../../src/saved/commands/request.js";
import { issueSaveWindow } from "../../../src/saved/commands/accept.js";
import type { SaveContext } from "../../../src/saved/save/observed.js";
import { membershipDigest } from "../../../src/saved/save/membership.js";
import type { SaveOutcome } from "../../../src/saved/save/outcome.js";
import { saveDraft } from "../../../src/saved/save/save.js";
import type { Saving } from "../../../src/saved/save/selection.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { initializeInstallation } from "../../../src/store/saved/bootstrap.js";
import { presentSets } from "../../../src/store/saved/labels/store.js";
import { requestIdOf } from "../../../src/store/saved/receipts/request-id.js";
import { applySavedTables } from "../../../src/store/saved/tables.js";
import type { PostgresOptions } from "../../../dist/store/open/postgres.js";
import { byIds, type Installed, nameOfTask } from "../saved/by-name.js";
import { plainContract } from "../saved/contract.js";
import { accept, key } from "../saved/saving.js";
import { openPool, randomName } from "../store/database.js";
import { insertReview } from "../store/reviews.js";

import type { decisions } from "./decisions.js";

export const principal = "someone@example.test";

type Decisions = ReturnType<typeof decisions>;
type Seen = Pick<SaveRequest, "installationId" | "restoreEpoch" | "draftSeq" | "codeSeq">;
/** Lists of the request as a client could send them. */
interface Sent {
  readonly versions?: readonly unknown[];
  /** As `byIds` takes them. */
  readonly edits: readonly unknown[];
}
type Completed = Extract<SaveOutcome, { state: "completed" }>;

export function completed(outcome: SaveOutcome): Completed {
  expect(outcome).toMatchObject({ state: "completed" });
  return outcome as Completed;
}

const tables = [
  ...["quasit_task_version", "quasit_case_version", "quasit_snapshot", "quasit_snapshot_task"],
  ...["quasit_snapshot_case", "quasit_workspace", "quasit_draft_change", "quasit_draft_check"],
  ...["quasit_command_receipt", "quasit_label"],
];

/** Every row that a save can write, as text. */
export async function savedRows(db: Queryable) {
  const rows = tables.map(table => `SELECT '${table}' AS "table", saved::text AS row FROM ${table} AS saved`);
  return (await db.query(`${rows.join(" UNION ALL ")} ORDER BY 1, 2`)).rows;
}

/** Make the draft live, as a publication does. */
async function publishDraft(db: Queryable, checkId?: string) {
  const id = randomUUID();
  const live = "FROM quasit_workspace AS head JOIN quasit_activation AS live ON live.id = head.live_activation";
  if (checkId === undefined) {
    const unchecked = `INSERT INTO quasit_validation SELECT $1, head.draft_snapshot, live.settings_id, 'full', '' ${live}`;
    await db.query(unchecked, [id]);
  }
  await insertReview(db, id, checkId ?? id);
  await db.query(
    `INSERT INTO quasit_activation
       (id, predecessor, snapshot_id, settings_id, validation_id, cause, actor, review_id, message)
     SELECT $1, live.seq, head.draft_snapshot, live.settings_id, $2, 'publication', 'someone', $1, '' ${live}`,
    [id, checkId ?? id],
  );
  await db.query(
    "UPDATE quasit_workspace SET live_activation = $1, code_seq = code_seq + 1, visible_seq = visible_seq + 1",
    [id],
  );
}

/** An installation in a namespace of its own, on the stores of a server that holds the lock. */
export async function savedWorkspace(url: string, { openStores }: Pick<Decisions, "openStores">) {
  const namespace = randomName("saves");
  const parameters = `?options=${encodeURIComponent(`-c search_path=${namespace}`)}`;
  const pool = openPool(url + parameters);
  onTestFinished(() => pool.end());
  const digests = { membership: membershipDigest({ tasks: [], cases: [] }), settings: emptySettingsDigest };
  const setup = await pool.connect();
  await setup.query(`CREATE SCHEMA ${namespace}; BEGIN`);
  await applySavedTables(setup);
  const { installationId } = await initializeInstallation(setup, digests);
  await setup.query("COMMIT");
  setup.release();

  const present: { context: SaveContext; installed: Installed; maySave: boolean } = {
    context: { contextId: "x1" },
    installed: { builtins: [], connections: [] },
    maySave: true,
  };

  async function open(options: PostgresOptions = {}) {
    const opened = await openStores(options, parameters);
    onTestFinished(() => opened.stores.close());
    const saving: Saving = {
      decide: opened.stores.decide,
      reads: pool,
      receiptKey: key,
      maySave: () => Promise.resolve(present.maySave),
      contextOf: () => Promise.resolve(present.context),
      onSaved: () => undefined,
    };
    return { ...opened, saving };
  }

  /** What an author sees who reads now. */
  async function seen(): Promise<Seen> {
    const { rows } = await pool.query(`SELECT installation_id AS "installationId", restore_epoch AS "restoreEpoch",
      draft_seq AS "draftSeq", code_seq AS "codeSeq" FROM quasit_workspace`);
    return rows[0] as Seen;
  }

  /** A command with a nonce of its own, from an author who saw `saw`. */
  async function command(sent: Sent, saw?: Seen) {
    const { restoreEpoch, ...heads } = saw ?? (await seen());
    const { rows } = await pool.query("SELECT extract(epoch FROM clock_timestamp())::float8 * 1000 AS now");
    const window = issueSaveWindow(key, { restoreEpoch, principal, now: (rows[0] as { now: number }).now });
    const requestId = requestIdOf(window, randomUUID());
    const sets = new Set((await presentSets(pool)).map(({ setId }) => setId));
    const edits = byIds(sent.edits, present.installed, sets);
    const request = { ...heads, restoreEpoch, requestId, versions: [], ...sent, edits };
    return accept(JSON.stringify(request, signedZero), { principal, installationId });
  }

  const owner = await open();
  return {
    ...owner,
    pool,
    present,
    seen,
    command,
    /** Open the stores of the next server, once the database has released the lock. */
    takeOver: () => vi.waitFor(() => open(), 15_000),
    save: async (sent: Sent, saw?: Seen) => saveDraft(owner.saving, await command(sent, saw)),
    /** By the check of this ID, or else by one that says nothing. */
    publish: (checkId?: string) => publishDraft(pool, checkId),
    /** When something last changed, or nothing. */
    stamp: async (...identity: string[]) => {
      const sql = "SELECT draft_seq FROM quasit_draft_change WHERE identity = $1";
      const { rows } = await pool.query(sql, [JSON.stringify(identity)]);
      return (rows as { draft_seq: string }[])[0]?.draft_seq;
    },
    /** The names of the tasks without their sets, and the owners of the cases in the draft. */
    members: async () => {
      const task = `SELECT (SELECT name FROM quasit_label WHERE kind = 'task' AND id = member.task_id
          ORDER BY seq DESC LIMIT 1) AS name, version_id AS version FROM quasit_snapshot_task AS member
        JOIN quasit_workspace AS head ON head.draft_snapshot = member.snapshot_id ORDER BY 1`;
      const one = `SELECT member.case_id AS id, member.task_id AS "taskId" FROM quasit_snapshot_case AS member
        JOIN quasit_workspace AS head ON head.draft_snapshot = member.snapshot_id ORDER BY 1`;
      const tasks = (await pool.query(task)).rows as { name: string; version: string }[];
      const cases = (await pool.query(one)).rows as { id: string; taskId: string }[];
      return { names: tasks.map(({ name }) => name), versions: tasks.map(({ version }) => version), cases };
    },
  };
}

export type SavedWorkspace = Awaited<ReturnType<typeof savedWorkspace>>;

/** A save whose reads, which follow its first decision, wait until `release`. */
export function heldReads(saving: Saving) {
  const reading = Promise.withResolvers<undefined>();
  const released = Promise.withResolvers<undefined>();
  const reads: Queryable = {
    query: async (text, values) => {
      reading.resolve(undefined);
      await released.promise;
      return saving.reads.query(text, values);
    },
  };
  return {
    saving: { ...saving, reads },
    selected: reading.promise,
    release: () => {
      released.resolve(undefined);
    },
  };
}

export const createTask = (name: string, source = "export default () => 1;\n", tools: readonly unknown[] = []) => ({
  op: "createTask",
  name,
  source,
  ...plainContract,
  tools,
});

/** Tasks with these names, created in one save, as originals under their names. */
export async function createTasks(workspace: Pick<SavedWorkspace, "save">, names: readonly string[]) {
  const { result } = completed(await workspace.save({ edits: names.map(name => createTask(name)) }));
  const originals = result.tasks.map(({ taskId, versionId }) => [nameOfTask(taskId), { taskId, versionId }] as const);
  return Object.fromEntries(originals) as Record<string, { taskId: string; versionId: string }>;
}
