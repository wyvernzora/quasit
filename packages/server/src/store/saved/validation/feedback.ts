import { codes, QuasitError } from "@quasit/core";

import type { CheckReport } from "../../../saved/check/result.js";
import type { CheckSubject } from "../../../saved/check/subject.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";
import { checkOf, type CheckRow, type PendingCheck } from "../draft/check.js";

type CheckedDraft = PendingCheck & Pick<CheckSubject, "attemptId">;

/** What the last check of a draft found. The draft may have been saved again since, or the context have changed. */
export interface DraftFeedback extends CheckedDraft {
  readonly report: CheckReport;
}

/** Change it whenever the form of a report changes. Feedback in another form is taken for none. */
const formVersion = 1;

/** The report as it is stored, which fits since it `fitsReport`. Encode it before a decision. */
export const reportBytes = (report: CheckReport): Uint8Array =>
  Buffer.from(JSON.stringify({ form: formVersion, report }));

const writeRow = `INSERT INTO quasit_draft_feedback
  (attempt_id, snapshot_id, context_id, draft_seq, changed_tasks, caller_tasks, report)
VALUES ($1, $2, $3, $4, $5::text[], $6::text[], $7)
ON CONFLICT (singleton) DO UPDATE SET attempt_id = excluded.attempt_id, snapshot_id = excluded.snapshot_id,
  context_id = excluded.context_id, draft_seq = excluded.draft_seq, changed_tasks = excluded.changed_tasks,
  caller_tasks = excluded.caller_tasks, report = excluded.report`;

/** Put the encoded report in place of the one before. `session` holds the lock of the workspace. */
export async function replaceFeedback(
  session: Queryable,
  { attemptId, snapshotId, contextId, scope }: CheckedDraft,
  report: Uint8Array,
) {
  const { draft, coverage } = scope;
  const lists = coverage === "all" ? [null, null] : [coverage.changed, coverage.callers];
  await guarded(session.query(writeRow, [attemptId, snapshotId, contextId, draft, ...lists, report]));
}

interface FeedbackRow extends CheckRow {
  readonly attemptId: string;
  readonly report: Uint8Array;
}

const readRow = `SELECT attempt_id AS "attemptId", snapshot_id AS "snapshotId", context_id AS "contextId",
  draft_seq AS draft, changed_tasks AS changed, caller_tasks AS callers, report FROM quasit_draft_feedback`;

type StoredReport = { readonly form?: unknown; readonly report: CheckReport } | null;

/** Nothing for a report in a form that this server does not know. */
function reportOf(bytes: Uint8Array) {
  let stored: StoredReport;
  try {
    stored = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as StoredReport;
  } catch {
    // Its own error quotes the text.
    throw new QuasitError(codes.internal, "The stored feedback on the draft cannot be read");
  }
  return stored?.form === formVersion ? stored.report : undefined;
}

/** Nothing if no check of a draft has finished, or if what one found is in a form that is not known. */
export async function readFeedback(db: Queryable): Promise<DraftFeedback | undefined> {
  const [row] = (await guarded(db.query(readRow))).rows as FeedbackRow[];
  const report = row && reportOf(row.report);
  return report && { ...checkOf(row), attemptId: row.attemptId, report };
}
