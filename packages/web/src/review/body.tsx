import { ChangedTasks, type ChangedRow } from "./changed-tasks.js";
import { Changes } from "./changes/view.js";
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
  /** What the version is called that this goes back to, if it is not the draft. */
  readonly earlier: string | undefined;
}

/**
 * What a review shows: the Publish panel, the changed tasks and the check beside what there is to accept,
 * what changes in each task and who calls it.
 */
export function ReviewBody({ open, rows, names, earlier }: Props) {
  const { examined, look } = open;
  const view = examined?.view;
  // One that ended before anything was found out is told by the Publish panel alone.
  const isChecked = examined !== undefined || look !== "done";
  return (
    <div className="grid grid-cols-1 @2xl:grid-cols-[300px_minmax(0,1fr)] items-start gap-3.5">
      <div
        role="complementary"
        aria-label={earlier === undefined ? "Draft" : "Earlier version"}
        className="flex min-w-0 flex-col gap-3.5"
      >
        <PublishPanel {...{ open, rows, names, earlier }} />
        {view && <ChangedTasks rows={rows} isDraft={earlier === undefined} />}
        {isChecked && <CheckPanel open={open} changed={rows.map(({ name }) => name)} names={names} />}
      </div>
      {view && (
        <section aria-label="Changes" className="flex min-w-0 flex-col gap-3">
          <ToAccept
            required={view.required}
            notRequired={view.notRequired}
            blocked={notAcceptableText(open)}
            accepted={open.accepted}
            error={open.acceptError}
            names={names}
          />
          <Changes open={open} tasks={view.changes.tasks} rows={rows} />
          <Reach view={view} names={names} />
        </section>
      )}
    </div>
  );
}
