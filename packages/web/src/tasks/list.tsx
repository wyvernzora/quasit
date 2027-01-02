import { useState } from "react";

import { Page, PageHeader } from "../controls/page-header.js";
import { Note, PanelTitle } from "../controls/panel.js";

import { NewTask } from "./create/new-task.js";
import { TaskReads } from "./reads.js";
import { emptyText, setOf, setText } from "./sets.js";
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

interface Listed {
  readonly rows: readonly TaskRow[];
  readonly set: string | undefined;
  readonly usage: Usage;
  readonly setUsage: (usage: Usage) => void;
  readonly shown: readonly TaskRow[];
  readonly marks: Props["marks"];
  readonly areWorkflowsRead: boolean;
}

function listed({ rows, set, usage, setUsage, shown, ...table }: Listed) {
  if (rows.length === 0) {
    return <Note title="The workspace has no tasks." />;
  }
  const title = set === undefined ? "Tasks" : "Set " + setText(set);
  return (
    <div className="grid grid-cols-[240px_minmax(0,1fr)] items-start gap-3.5">
      <SetsPanel view="tasks" sets={rows.map(row => setOf(row.task.name))} current={set} />
      <div className="flex min-w-0 flex-col gap-3.5">
        {usageSelect(usage, setUsage)}
        <section aria-label={title} className="flex flex-col gap-2">
          {set !== undefined && <PanelTitle>{title}</PanelTitle>}
          {isKnown(usage, table.areWorkflowsRead) ? (
            tasksShown(shown, emptyText(set, usage), table)
          ) : (
            <Note title="The workflows are not read yet">Nothing tells until then which tasks a workflow starts.</Note>
          )}
        </section>
      </div>
    </div>
  );
}

/** Whether it can be told which tasks are used so. What another task calls is known without the workflows. */
const isKnown = (usage: Usage, areWorkflowsRead: boolean) => areWorkflowsRead || usage === "all" || usage === "called";

const tasksShown = (
  rows: readonly TaskRow[],
  whyNone: string | undefined,
  table: Pick<Listed, "marks" | "areWorkflowsRead">,
) => (rows.length === 0 ? <Note title="No tasks match">{whyNone}</Note> : <TaskTable rows={rows} {...table} />);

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
  /** What the draft makes of the tasks it changes, by name; none while it changes nothing. */
  readonly marks: ReadonlyMap<string, DraftMark> | undefined;
  /** The set the list is narrowed to, none for all tasks. */
  readonly set: string | undefined;
  /** Whether the workflows that start each were read. */
  readonly areWorkflowsRead: boolean;
}

/** The workspace's tasks beside the sets their names make, narrowed to a set and by how each is used. */
export function TaskList({ rows, marks, set, areWorkflowsRead }: Props) {
  const [usage, setUsage] = useState<Usage>("all");
  const shown = rows?.filter(row => (set === undefined || setOf(row.task.name) === set) && shows(row, usage)) ?? [];
  return (
    <Page label="Tasks">
      <PageHeader title="Tasks" actions={rows && <NewTask set={set ?? ""} taken={rows.map(({ task }) => task)} />} />
      <TaskReads />
      {rows && listed({ rows, set, usage, setUsage, shown, marks, areWorkflowsRead })}
    </Page>
  );
}
