import { type CheckRequest, combined, type SaveCoverage, type SaveScope } from "../../../saved/check/queue.js";
import type { ObjectId } from "../../../saved/identity/ids.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

import { headsOf, readWorkspace, type WorkspaceHeads } from "./heads.js";

/** A check of a draft that nobody has finished. */
export type PendingCheck = CheckRequest<SaveScope>;

/** How a check of a draft is stored, whether asked for or done. Both lists are null where it is of every task. */
export interface CheckRow {
  readonly snapshotId: string;
  readonly contextId: string;
  readonly draft: string;
  readonly changed: readonly ObjectId[] | null;
  readonly callers: readonly ObjectId[] | null;
}

const readCheck = `SELECT snapshot_id AS "snapshotId", context_id AS "contextId", draft_seq AS draft,
  changed_tasks AS changed, caller_tasks AS callers FROM quasit_draft_check`;

const readHeadsAndCheck = `SELECT * FROM (${readWorkspace}) AS head LEFT JOIN (${readCheck}) AS pending ON true`;

const writeCheck = `INSERT INTO quasit_draft_check (snapshot_id, context_id, draft_seq, changed_tasks, caller_tasks)
VALUES ($1, $2, $3, $4::text[], $5::text[])
ON CONFLICT (singleton) DO UPDATE SET snapshot_id = excluded.snapshot_id, context_id = excluded.context_id,
  draft_seq = excluded.draft_seq, changed_tasks = excluded.changed_tasks, caller_tasks = excluded.caller_tasks`;

const uncheckedOf = ({ contextId, scope }: PendingCheck) => ({ contextId, coverage: scope.coverage });

export function checkOf({ snapshotId, contextId, draft, changed, callers }: CheckRow): PendingCheck {
  const coverage = changed && callers ? { changed, callers } : "all";
  return { snapshotId, contextId, scope: { kind: "save", draft: BigInt(draft), coverage } };
}

export async function pendingCheck(db: Queryable): Promise<PendingCheck | undefined> {
  const [row] = (await guarded(db.query(readCheck))).rows as CheckRow[];
  return row && checkOf(row);
}

/** The heads and what waits to be checked, both of one moment: no save comes between them. */
export interface HeadsAndCheck {
  readonly heads: WorkspaceHeads;
  readonly check: PendingCheck | undefined;
}

export async function headsAndCheck(db: Queryable): Promise<HeadsAndCheck> {
  const { rows } = await guarded(db.query(readHeadsAndCheck));
  const [row] = rows as readonly (CheckRow | { readonly snapshotId: null })[];
  return { heads: headsOf(rows), check: row && row.snapshotId !== null ? checkOf(row) : undefined };
}

/**
 * Ask for the check of a new draft in place of the one that was asked for before, whose tasks it takes over. Answers
 * what is asked for now. `session` holds the lock of the workspace.
 */
export async function requestCheck(session: Queryable, asked: PendingCheck): Promise<PendingCheck> {
  const earlier = await pendingCheck(session);
  const { coverage } = combined(earlier && uncheckedOf(earlier), uncheckedOf(asked));
  const lists = coverage === "all" ? [null, null] : [coverage.changed, coverage.callers];
  await guarded(session.query(writeCheck, [asked.snapshotId, asked.contextId, asked.scope.draft, ...lists]));
  return { ...asked, scope: { ...asked.scope, coverage } };
}

/** Whether a check of `checked` looked at all that is asked for. What a check goes on to look at makes it wider. */
function isCovered(asked: SaveCoverage, checked: SaveCoverage) {
  if (checked === "all" || asked === "all") {
    return checked === "all";
  }
  const tasks = new Set([...checked.changed, ...checked.callers]);
  return [...asked.changed, ...asked.callers].every(id => tasks.has(id));
}

/** Whether this check, which may be a wider one, is what the draft waits for. `session` holds the lock here too. */
export async function isRequested(session: Queryable, { snapshotId, contextId, scope }: PendingCheck) {
  const pending = await pendingCheck(session);
  return (
    pending?.snapshotId === snapshotId &&
    pending.contextId === contextId &&
    pending.scope.draft === scope.draft &&
    isCovered(pending.scope.coverage, scope.coverage)
  );
}

/** The draft waits for no check any more. The same decision has found that the one it waited for `isRequested`. */
export async function removeCheck(session: Queryable) {
  await guarded(session.query("DELETE FROM quasit_draft_check"));
}
