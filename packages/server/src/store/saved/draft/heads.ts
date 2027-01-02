import { codes, QuasitError } from "@quasit/core";

import type { Heads } from "../../../saved/save/observed.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

/** The one row of the workspace: what is selected, and in which installation and restore epoch. */
export interface WorkspaceHeads extends Heads {
  readonly installationId: string;
  /** Decimal text, as the windows of commands have it. */
  readonly restoreEpoch: string;
  /** Counts the saves that gave a set or a task another label. */
  readonly labelSeq: bigint;
  readonly visibleSeq: bigint;
  /** Counts the servers that took over the installation. */
  readonly ownerGeneration: bigint;
}

type HeadRow = { readonly [Field in keyof WorkspaceHeads]: string };

const columns = `installation_id AS "installationId", restore_epoch AS "restoreEpoch", draft_snapshot AS "draftId",
  live_activation AS "liveId", draft_seq AS "draftSeq", code_seq AS "codeSeq", label_seq AS "labelSeq",
  visible_seq AS "visibleSeq", owner_generation AS "ownerGeneration"`;

export const readWorkspace = `SELECT ${columns} FROM quasit_workspace`;

/** One statement, since a secret can get a value without other settings. */
const readWithSecrets = `SELECT ${columns}, ARRAY(SELECT name FROM quasit_secrets ORDER BY name COLLATE "C") AS held
FROM quasit_workspace`;

/**
 * The workspace alone: after a wait for the lock, Postgres reads this row again, but a table joined to it as it was
 * before the wait.
 */
const lockWorkspace = `${readWorkspace} FOR UPDATE`;

const advanceDraft = `UPDATE quasit_workspace
SET draft_snapshot = $1, draft_seq = draft_seq + 1, visible_seq = visible_seq + 1 RETURNING ${columns}`;

const advanceLive = `UPDATE quasit_workspace
SET live_activation = $1, visible_seq = visible_seq + 1 RETURNING ${columns}`;

const advanceCode = `UPDATE quasit_workspace
SET live_activation = $1, code_seq = code_seq + 1, visible_seq = visible_seq + 1 RETURNING ${columns}`;

const advanceLabels = `UPDATE quasit_workspace
SET label_seq = label_seq + 1, visible_seq = visible_seq + 1 RETURNING ${columns}`;

/** The rows can have more than the heads. */
export function headsOf(rows: readonly unknown[]): WorkspaceHeads {
  const [row] = rows as readonly HeadRow[];
  if (!row) {
    throw new QuasitError(codes.invalid, "The saved installation is not initialized");
  }
  const { installationId, restoreEpoch, draftId, liveId } = row;
  return {
    ...{ installationId, restoreEpoch, draftId, liveId },
    draftSeq: BigInt(row.draftSeq),
    codeSeq: BigInt(row.codeSeq),
    labelSeq: BigInt(row.labelSeq),
    visibleSeq: BigInt(row.visibleSeq),
    ownerGeneration: BigInt(row.ownerGeneration),
  };
}

/** The heads as they are now, which may be others at once. */
export const readHeads = async (db: Queryable) => headsOf((await guarded(db.query(readWorkspace))).rows);

/** The heads, and the names of the secrets that had a value then. No value is read. */
export async function readHeadsWithSecrets(db: Queryable) {
  const { rows } = await guarded(db.query(readWithSecrets));
  const [row] = rows as readonly { readonly held: readonly string[] }[];
  return { heads: headsOf(rows), held: row?.held ?? [] };
}

/** The heads, which nobody else changes until the transaction of `session` ends. */
export const lockHeads = async (session: Queryable) => headsOf((await guarded(session.query(lockWorkspace))).rows);

/** Make a stored snapshot the draft, and answer the heads after it. */
export const selectDraft = async (session: Queryable, draftId: string) =>
  headsOf((await guarded(session.query(advanceDraft, [draftId]))).rows);

/** Make a stored activation live whose snapshot is the one that was, and answer the heads after it. */
export const selectOperation = async (session: Queryable, activationId: string) =>
  headsOf((await guarded(session.query(advanceLive, [activationId]))).rows);

/** Make a stored activation of other code live, and answer the heads after it. The draft is as it was. */
export const selectCode = async (session: Queryable, activationId: string) =>
  headsOf((await guarded(session.query(advanceCode, [activationId]))).rows);

/** Count the labels that were just given, and answer the heads after them. */
export const countLabels = async (session: Queryable) => headsOf((await guarded(session.query(advanceLabels))).rows);
