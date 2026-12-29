import { useState } from "react";

import { Page, PageHeader } from "../controls/page-header.js";
import { Note, PanelTitle } from "../controls/panel.js";

import type { DraftMark } from "./drafted.js";
import { NewTask } from "./create/new-task.js";
import { emptyText, inSet, readFailure } from "./sets.js";
import { TaskSetsPanel } from "./sets-panel.js";
import { shows, type TaskRow, type Usage } from "./entries.js";
import { TaskTable } from "./table.js";

const usages: readonly { readonly value: Usage; readonly label: string }[] = [
  { value: "all", label: "All tasks" },
  { value: "started", label: "Started by a workflow" },
  { value: "called", label: "Called by another task" },
  { value: "unused", label: "Unused" },
];

const field =
  "min-h-[34px] rounded-md border border-input bg-card px-[9px] py-1 font-normal focus-visible:outline-solid";

interface Listed {
  readonly rows: readonly TaskRow[];
  readonly set: string;
  readonly usage: Usage;
  readonly setUsage: (usage: Usage) => void;
  readonly shown: readonly TaskRow[];
  readonly marks: Props["marks"];
}

function listed({ rows, set, usage, setUsage, shown, marks }: Listed) {
  if (rows.length === 0) {
    return <Note title="The workspace has no tasks." />;
  }
  const title = set ? "Task set " + set : "Tasks";
  return (
    <div className="grid grid-cols-[240px_minmax(0,1fr)] items-start gap-3.5">
      <TaskSetsPanel names={rows.map(row => row.task.name)} current={set} />
      <div className="flex min-w-0 flex-col gap-3.5">
        {usageSelect(usage, setUsage)}
        <section aria-label={title} className="flex flex-col gap-2">
          {set && <PanelTitle>{title}</PanelTitle>}
          {shown.length === 0 ? (
            <Note title="No tasks match">{emptyText(set, usage)}</Note>
          ) : (
            <TaskTable rows={shown} marks={marks} />
          )}
        </section>
      </div>
    </div>
  );
}

function usageSelect(usage: Usage, setUsage: (usage: Usage) => void) {
  return (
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
  );
}

interface Props {
  /** The rows once the tasks are read. */
  readonly rows: readonly TaskRow[] | undefined;
  /** What the draft makes of the tasks it holds files of, by path; none while it changes nothing. */
  readonly marks: ReadonlyMap<string, DraftMark> | undefined;
  /** The set the list is narrowed to, "" for all tasks. */
  readonly set: string;
  /** The server's refusal to list the tasks; the rows read before it, if any, are still shown. */
  readonly error: string | undefined;
  /** Why the workflows that start each task are not shown, when they could not be read. */
  readonly settingsError: string | undefined;
}

/** The workspace's tasks beside the sets their names make, narrowed to a set and by how each is used. */
export function TaskList({ rows, marks, set, error, settingsError }: Props) {
  const [usage, setUsage] = useState<Usage>("all");
  const shown = rows?.filter(row => inSet(row.task.name, set) && shows(row, usage)) ?? [];
  return (
    <Page label="Tasks">
      <PageHeader title="Tasks" actions={<NewTask set={set} />} />
      {settingsError && <p className="text-muted-foreground">The workflows could not be read: {settingsError}</p>}
      {error !== undefined && (
        <Note title={readFailure(error, rows !== undefined)} alert>
          {marks ? undefined : "The problems button in the header lists what the server reports."}
        </Note>
      )}
      {rows === undefined
        ? error === undefined && <p className="text-muted-foreground">Reading the tasks…</p>
        : listed({ rows, set, usage, setUsage, shown, marks })}
    </Page>
  );
}
