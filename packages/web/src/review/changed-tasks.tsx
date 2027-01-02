import type { ReviewView } from "@quasit/api/internal";

import { Panel, PanelTitle } from "../controls/panel.js";
import { TextLink } from "../controls/text-link.js";
import { DropButton } from "../draft/drop/dialog.js";
import { taskHash } from "../routes/hashes.js";

import { changeLine } from "./field-words.js";
import { fromTitle } from "./flight/use-focus.js";
import type { Names } from "./names.js";
import { reviewAnew } from "./opened/follow.js";

type Changes = ReviewView["changes"];

export interface ChangedRow {
  readonly taskId: string;
  readonly name: string;
  /** What it was called when what is live was published, if that is another name. */
  readonly earlierName?: string | undefined;
  /** What changes of it, by the fields that the server names. */
  readonly line: string;
  readonly isRemoved: boolean;
}

/** What a task was called when what is live was published, if it is in that and is called something else by now. */
function earlierNameOf(taskId: string, nameNow: string, { tasks, names }: Pick<Changes, "tasks" | "names">) {
  const isNew = tasks.some(task => task.taskId === taskId && task.before === null);
  const told = names.find(each => each.taskId === taskId);
  const earlierName = told?.earlierName ?? told?.name;
  return isNew || earlierName === nameNow ? undefined : earlierName;
}

/** A row for each task that changes, or of which a case does, by name. */
export function changedRows(changes: Pick<Changes, "tasks" | "cases" | "names">, names: Names): ChangedRow[] {
  const { tasks, cases } = changes;
  const owners = cases.flatMap(({ before, after }) => [
    ...new Set([before, after].flatMap(side => (side ? [side.taskId] : []))),
  ]);
  const byId = new Map(tasks.map(task => [task.taskId, task]));
  const rows = [...new Set([...byId.keys(), ...owners])].map(taskId => {
    const task = byId.get(taskId);
    const line = changeLine(task, owners.filter(owner => owner === taskId).length);
    const name = names.task(taskId);
    return { taskId, name, earlierName: earlierNameOf(taskId, name, changes), line, isRemoved: task?.after === null };
  });
  return rows.sort((one, other) => one.name.localeCompare(other.name, "en"));
}

interface Props {
  readonly rows: readonly ChangedRow[];
  /** Whether it is the draft that changes them, which can drop that. */
  readonly isDraft: boolean;
}

/** The tasks that change, one row each with what changes of it, and for the draft the button that drops that or all. */
export function ChangedTasks({ rows, isDraft }: Props) {
  return (
    <Panel role="region" aria-label="Changed tasks">
      <PanelTitle>Changed tasks</PanelTitle>
      {rows.map(row => (
        <div key={row.taskId} className="flex min-w-0 items-start gap-2.5">
          <span className="min-w-0 flex-1">{changeOf(row)}</span>
          {isDraft && (
            <DropButton small asked={{ taskId: row.taskId }} onDone={fromTitle(reviewAnew)}>
              {row.isRemoved ? "Bring back" : "Drop changes"}
            </DropButton>
          )}
        </div>
      ))}
      {isDraft && (
        <div>
          <DropButton small look="danger" asked={{}} onDone={fromTitle(reviewAnew)}>
            Drop the whole draft…
          </DropButton>
        </div>
      )}
    </Panel>
  );
}

const changeOf = ({ taskId, name, earlierName, line }: ChangedRow) => (
  <>
    <TextLink href={taskHash(taskId)} className="font-mono text-[12px] font-semibold [overflow-wrap:anywhere]">
      {name}
    </TextLink>
    <span className="block text-[12.5px] text-muted-foreground">{line}</span>
    {earlierName !== undefined && (
      <span className="block text-[12.5px] text-muted-foreground [overflow-wrap:anywhere]">
        Called {earlierName} when the live version was published.
      </span>
    )}
  </>
);
