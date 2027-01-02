import { useState } from "react";

import { Page, PageHeader } from "../controls/page-header.js";
import { Note, PanelTitle } from "../controls/panel.js";
import { useSets } from "../saved/sets.js";

import { NewTask } from "./create/new-task.js";
import { TaskReads } from "./reads.js";
import { emptyText, type SetLabel, setAt, setRows, setTitle } from "./sets.js";
import type { DraftMark } from "./saved.js";
import { SetsPanel } from "./sets-panel.js";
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

interface Listed extends Pick<Props, "marks" | "areWorkflowsRead"> {
  readonly rows: readonly TaskRow[];
  /** The address of the set that they are narrowed to. */
  readonly address: string | undefined;
}

/** The tasks beside their sets, narrowed to a set and by how each is used. */
function Listed({ rows, address, ...table }: Listed) {
  const [usage, setUsage] = useState<Usage>("all");
  const sets = useSets();
  if (rows.length === 0 && sets.length === 0) {
    return <Note title={noTasks} />;
  }
  const set = setAt(address, sets);
  const narrowed = address === undefined ? rows : rows.filter(({ task }) => task.setId === set?.setId);
  const title = address === undefined ? "Tasks" : setTitle(set);
  const inSets = setRows(
    rows.map(({ task }) => task.setId),
    sets,
  );
  return (
    <div className="grid grid-cols-[240px_minmax(0,1fr)] items-start gap-3.5">
      <SetsPanel view="tasks" sets={inSets} total={rows.length} current={address} />
      <div className="flex min-w-0 flex-col gap-3.5">
        {usageSelect(usage, setUsage)}
        <section aria-label={title} className="flex flex-col gap-2">
          {address !== undefined && <PanelTitle>{title}</PanelTitle>}
          {narrowed.length === 0 ? (
            <Note title={address === undefined ? noTasks : "No tasks in this set"} />
          ) : (
            tasksUsed(narrowed, { usage, set }, table)
          )}
        </section>
      </div>
    </div>
  );
}

/** Whether it can be told which tasks are used so. What another task calls is known without the workflows. */
const isKnown = (usage: Usage, areWorkflowsRead: boolean) => areWorkflowsRead || usage === "all" || usage === "called";

const noTasks = "The workspace has no tasks.";

/** Those of the tasks of a set, or of all, that are used as the filter asks, or why none is shown. */
function tasksUsed(
  rows: readonly TaskRow[],
  { usage, set }: { readonly usage: Usage; readonly set: SetLabel | undefined },
  table: Pick<Listed, "marks" | "areWorkflowsRead">,
) {
  if (!isKnown(usage, table.areWorkflowsRead)) {
    return <Note title="The workflows are not read yet">Nothing tells until then which tasks a workflow starts.</Note>;
  }
  const shown = rows.filter(row => shows(row, usage));
  return shown.length === 0 ? (
    <Note title="No tasks match">{emptyText(set?.name, usage)}</Note>
  ) : (
    <TaskTable rows={shown} {...table} />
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
  /** What the draft makes of the tasks it changes, by ID; none while it changes nothing. */
  readonly marks: ReadonlyMap<string, DraftMark> | undefined;
  /** The address of the set that the list is narrowed to, none for all tasks. */
  readonly set: string | undefined;
  /** Whether the workflows that start each were read. */
  readonly areWorkflowsRead: boolean;
}

/** The workspace's tasks beside the sets their names make, narrowed to a set and by how each is used. */
export function TaskList({ rows, marks, set, areWorkflowsRead }: Props) {
  const startSet = setAt(set, useSets())?.setId ?? null;
  return (
    <Page label="Tasks">
      <PageHeader title="Tasks" actions={rows && <NewTask setId={startSet} taken={rows.map(({ task }) => task)} />} />
      <TaskReads />
      {rows && <Listed address={set} {...{ rows, marks, areWorkflowsRead }} />}
    </Page>
  );
}
