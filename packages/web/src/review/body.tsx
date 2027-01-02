import { useReviewCases } from "./cases/candidate.js";
import { CasesPanel } from "./cases/panel.js";
import { ChangedTasks, type ChangedRow } from "./changed-tasks.js";
import { CheckPanel } from "./check-panel.js";
import type { Names } from "./names.js";
import type { ReviewOpen } from "./opened/store.js";
import { PublishPanel } from "./publish-panel.js";
import { Reach } from "./reach.js";
import { notAcceptableText } from "./standing.js";
import { ToAccept } from "./to-accept.js";

interface Props {
  readonly open: ReviewOpen;
  readonly rows: readonly ChangedRow[];
  readonly names: Names;
}

/**
 * The review of a draft with changes: the Publish panel, the changed tasks, the check and the cases beside what there is
 * to accept and who calls what changes.
 */
export function ReviewBody({ open, rows, names }: Props) {
  const { examined, look } = open;
  const view = examined?.view;
  const { candidate, cases, isFailing } = useReviewCases(open.review, rows);
  // One that ended before anything was found out is told by the Publish panel alone.
  const isChecked = examined !== undefined || look !== "done";
  return (
    <div className="grid md:grid-cols-[300px_minmax(0,1fr)] items-start gap-3.5">
      <div role="complementary" aria-label="Draft" className="flex min-w-0 flex-col gap-3.5">
        <PublishPanel {...{ open, rows, names }} hasFailedCase={isFailing} />
        {view && <ChangedTasks rows={rows} />}
        {isChecked && <CheckPanel open={open} changed={rows.map(({ name }) => name)} names={names} />}
        {view && <CasesPanel {...{ view, candidate, cases, names }} />}
      </div>
      {view && (
        <section aria-label="Changes" className="flex min-w-0 flex-col gap-3">
          <ToAccept
            required={view.required}
            blocked={notAcceptableText(open)}
            accepted={open.accepted}
            error={open.acceptError}
            names={names}
          />
          <Reach view={view} names={names} />
        </section>
      )}
    </div>
  );
}
