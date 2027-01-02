import { useState } from "react";

import type { ReviewView, SavedTask } from "@quasit/api/internal";

import { Help, Panel } from "../../controls/panel.js";
import { Reading } from "../../controls/read-failure.js";
import { live } from "../../saved/members.js";
import { linkedNow } from "../../tasks/linked.js";
import { targetName } from "../../tasks/saved.js";
import type { ChangedRow } from "../changed-tasks.js";
import type { ReviewOpen } from "../opened/store.js";

import { readChanged } from "./read.js";
import { TaskChanges } from "./task-changes.js";

type Changed = ReviewView["changes"]["tasks"][number];

/** With more tasks than this only the first is open, since each that is open makes an editor for each of its fields. */
const mostOpen = 3;

interface Props {
  readonly open: ReviewOpen;
  readonly tasks: readonly Changed[];
  /** What each is called and what changes of it, in the order to show them. */
  readonly rows: readonly ChangedRow[];
}

/** What changes in each task, in the versions that the review is of, whatever the draft has by now. */
export function Changes({ open: { review, versions, versionsError }, tasks, rows }: Props) {
  if (tasks.length === 0) {
    return null;
  }
  if (!versions) {
    return <Reading what="The changes" error={versionsError} onRetry={() => void readChanged(review.reviewId)} />;
  }
  const byId = new Map(tasks.map(task => [task.taskId, task]));
  const shown = rows.flatMap(row => {
    // A row can be of a task of which only a case changes.
    const task = byId.get(row.taskId);
    return task ? [{ row, task }] : [];
  });
  return shown.map(({ row, task }, index) => (
    <TaskPanel
      key={review.reviewId + "/" + task.taskId}
      {...{ row, task, versions }}
      startsOpen={task.after !== null && (index === 0 || shown.length <= mostOpen)}
    />
  ));
}

interface TaskProps {
  readonly row: ChangedRow;
  readonly task: Changed;
  readonly versions: ReadonlyMap<string, SavedTask>;
  readonly startsOpen: boolean;
}

function TaskPanel({ row, task, versions, startsOpen }: TaskProps) {
  const [isOpen, setIsOpen] = useState(startsOpen);
  return (
    <Panel>
      <details
        open={isOpen}
        onToggle={({ currentTarget }) => {
          setIsOpen(currentTarget.open);
        }}
      >
        <summary className="cursor-pointer [overflow-wrap:anywhere]">
          <span className="font-mono text-[12px] font-semibold">{row.name}</span>{" "}
          <span className="text-[12.5px] text-muted-foreground">{row.line}</span>
        </summary>
        {isOpen && <div className="mt-2.5 flex min-w-0 flex-col gap-3">{changesOf(task, versions)}</div>}
      </details>
    </Panel>
  );
}

function changesOf({ before, after, fields }: Changed, versions: ReadonlyMap<string, SavedTask>) {
  const was = before === null ? null : versions.get(before);
  const is = after === null ? null : versions.get(after);
  if (was === undefined || is === undefined) {
    return (
      <Help role="status">
        A version that this review is of could not be read any more, so nothing is compared. Review the draft again to
        see its changes.
      </Help>
    );
  }
  const linked = linkedNow();
  const tasks = new Map([...(live.snapshot().value?.tasks ?? []), ...linked.tasks]);
  return <TaskChanges before={was} after={is} fields={fields} nameOf={to => targetName(to, { ...linked, tasks })} />;
}
