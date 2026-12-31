import { type CheckRequest, combined, type SaveScope } from "../../../saved/check/queue.js";
import type { ObjectId } from "../../../saved/identity/ids.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

/** A check of a draft that nobody has finished. */
export type PendingCheck = CheckRequest<SaveScope>;

interface CheckRow {
  readonly snapshotId: string;
  readonly contextId: string;
  readonly draft: string;
  readonly changed: readonly ObjectId[] | null;
  readonly callers: readonly ObjectId[] | null;
}

const readCheck = `SELECT snapshot_id AS "snapshotId", context_id AS "contextId", draft_seq AS draft,
  changed_tasks AS changed, caller_tasks AS callers FROM quasit_draft_check`;

const writeCheck = `INSERT INTO quasit_draft_check (snapshot_id, context_id, draft_seq, changed_tasks, caller_tasks)
VALUES ($1, $2, $3, $4::text[], $5::text[])
ON CONFLICT (singleton) DO UPDATE SET snapshot_id = excluded.snapshot_id, context_id = excluded.context_id,
  draft_seq = excluded.draft_seq, changed_tasks = excluded.changed_tasks, caller_tasks = excluded.caller_tasks`;

const uncheckedOf = ({ contextId, scope }: PendingCheck) => ({ contextId, coverage: scope.coverage });

export async function pendingCheck(db: Queryable): Promise<PendingCheck | undefined> {
  const [row] = (await guarded(db.query(readCheck))).rows as CheckRow[];
  if (!row) {
    return undefined;
  }
  const { snapshotId, contextId, draft, changed, callers } = row;
  const coverage = changed && callers ? { changed, callers } : "all";
  return { snapshotId, contextId, scope: { kind: "save", draft: BigInt(draft), coverage } };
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

/** The draft waits for no check any more. `session` holds the lock of the workspace. */
export async function removeCheck(session: Queryable) {
  await guarded(session.query("DELETE FROM quasit_draft_check"));
}
