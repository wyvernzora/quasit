import { codes, QuasitError } from "@quasit/core";

import type { Heads } from "../../../saved/save/observed.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

/** The one row of the workspace: what is selected, and in which installation and restore epoch. */
export interface WorkspaceHeads extends Heads {
  readonly installationId: string;
  /** Decimal text, as the windows of commands have it. */
  readonly restoreEpoch: string;
  readonly visibleSeq: bigint;
}

type HeadRow = { readonly [Field in keyof WorkspaceHeads]: string };

const columns = `installation_id AS "installationId", restore_epoch AS "restoreEpoch", draft_snapshot AS "draftId",
  live_activation AS "liveId", draft_seq AS "draftSeq", code_seq AS "codeSeq", visible_seq AS "visibleSeq"`;

/**
 * The workspace alone: after a wait for the lock, Postgres reads this row again, but a table joined to it as it was
 * before the wait.
 */
const lockWorkspace = `SELECT ${columns} FROM quasit_workspace FOR UPDATE`;

const advanceDraft = `UPDATE quasit_workspace
SET draft_snapshot = $1, draft_seq = draft_seq + 1, visible_seq = visible_seq + 1 RETURNING ${columns}`;

function headsOf(rows: readonly unknown[]): WorkspaceHeads {
  const [row] = rows as readonly HeadRow[];
  if (!row) {
    throw new QuasitError(codes.invalid, "The saved installation is not initialized");
  }
  const { draftSeq, codeSeq, visibleSeq, ...ids } = row;
  return { ...ids, draftSeq: BigInt(draftSeq), codeSeq: BigInt(codeSeq), visibleSeq: BigInt(visibleSeq) };
}

/** The heads, which nobody else changes until the transaction of `session` ends. */
export const lockHeads = async (session: Queryable) => headsOf((await guarded(session.query(lockWorkspace))).rows);

/** Make a stored snapshot the draft, and answer the heads after it. */
export const selectDraft = async (session: Queryable, draftId: string) =>
  headsOf((await guarded(session.query(advanceDraft, [draftId]))).rows);
