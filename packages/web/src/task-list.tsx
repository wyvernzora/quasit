import { useState } from "react";

import { Page, PageHeader } from "./page-header.js";
import { Panel, PanelTitle } from "./panel.js";
import { emptyText, inSet } from "./task-sets.js";
import { TaskSetsPanel } from "./task-sets-panel.js";
import { shows, type TaskRow, type Usage } from "./tasks.js";
import { TaskTable } from "./task-table.js";

const usages: readonly { readonly value: Usage; readonly label: string }[] = [
  { value: "all", label: "All tasks" },
  { value: "started", label: "Started by a workflow" },
  { value: "called", label: "Called by another task" },
  { value: "unused", label: "Unused" },
];

const field =
  "min-h-[34px] rounded-md border border-input bg-card px-[9px] py-1 font-normal focus-visible:outline-solid";

interface Props {
  /** The rows once the tasks are read. */
  readonly rows: readonly TaskRow[] | undefined;
  /** The set the list is narrowed to, "" for all tasks. */
  readonly set: string;
  /** The server's refusal to list the tasks. */
  readonly error: string | undefined;
  /** Why the workflows that start each task are not shown, when they could not be read. */
  readonly settingsError: string | undefined;
}

interface NoteProps {
  readonly title: string;
  readonly alert?: boolean;
  readonly children?: string | undefined;
}

/** What stands in for the table: a panel with a line in bold and, below it, what to do; an alert for a failure. */
function Note({ title, alert = false, children }: NoteProps) {
  return (
    <Panel role={alert ? "alert" : undefined} className="items-start px-5 py-[22px]">
      <strong className="text-[16px]">{title}</strong>
      {children && <span className="max-w-[70ch] text-ink-2">{children}</span>}
    </Panel>
  );
}

/** The workspace's tasks beside the sets their names make, narrowed to a set and by how each is used. */
export function TaskList({ rows, set, error, settingsError }: Props) {
  const [usage, setUsage] = useState<Usage>("all");
  const shown = rows?.filter(row => inSet(row.task.name, set) && shows(row, usage)) ?? [];
  const title = set ? "Task set " + set : "Tasks";
  return (
    <Page label="Tasks">
      <PageHeader title="Tasks" />
      {settingsError && <p className="text-muted-foreground">The workflows could not be read: {settingsError}</p>}
      {error !== undefined ? (
        <Note title={"The tasks could not be read: " + error} alert>
          The problems button in the header lists what the server reports.
        </Note>
      ) : rows === undefined ? (
        <p className="text-muted-foreground">Reading the tasks…</p>
      ) : rows.length === 0 ? (
        <Note title="The workspace has no tasks." />
      ) : (
        <div className="grid grid-cols-[240px_minmax(0,1fr)] items-start gap-3.5">
          <TaskSetsPanel names={rows.map(row => row.task.name)} current={set} />
          <div className="flex min-w-0 flex-col gap-3.5">
            <label className="flex items-center gap-[7px] font-semibold">
              Show
              <select
                name="usage"
                className={field}
                value={usage}
                onChange={event => {
                  setUsage(event.target.value as Usage);
                }}
              >
                {usages.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <section aria-label={title} className="flex flex-col gap-2">
              {set && <PanelTitle>{title}</PanelTitle>}
              {shown.length === 0 ? (
                <Note title="No tasks match">{emptyText(set, usage)}</Note>
              ) : (
                <TaskTable rows={shown} />
              )}
            </section>
          </div>
        </div>
      )}
    </Page>
  );
}
