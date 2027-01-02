import { useRef, useState } from "react";

import { Page, PageHeader } from "../controls/page-header.js";
import { Note, PanelTitle } from "../controls/panel.js";
import { useSets } from "../saved/sets.js";

import { NewTask } from "./create/new-task.js";
import { TaskReads } from "./reads.js";
import { SetActions } from "./rename/set.js";
import { emptyText, type SetLabel, setAt, setRows, setTitle } from "./sets.js";
import type { DraftMark } from "./saved.js";
import { SetsPanel } from "./sets-panel.js";
import { shows, type TaskRow, type Usage } from "./entries.js";
import { TaskTable } from "./table.js";

const usages: readonly { readonly value: Usage; readonly label: string }[] = [
  { value: "all", label: "All tasks" },
  { value: "started", label: "Started by an automation" },
  { value: "called", label: "Called by another task" },
  { value: "unused", label: "Unused" },
];

const field =
  "min-h-[34px] min-w-0 rounded-md border border-input bg-card px-[9px] py-1 font-normal focus-visible:outline-solid";

interface Listed extends Pick<Props, "marks" | "areAutomationsRead" | "isUsed"> {
  readonly rows: readonly TaskRow[];
  /** The address of the set that they are narrowed to. */
  readonly address: string | undefined;
  readonly onDeleted: () => void;
}

/** The set of an address with the tasks in it, and what both are called. Without an address these are all tasks. */
function narrowedTo(address: string | undefined, rows: readonly TaskRow[], sets: ReturnType<typeof useSets>) {
  if (address === undefined) {
    return { set: undefined, title: "Tasks", narrowed: rows };
  }
  const set = setAt(address, sets);
  return { set, title: setTitle(set), narrowed: rows.filter(({ task }) => task.setId === set?.setId) };
}

/** The tasks beside their sets, narrowed to a set and by how each is used. */
function Listed({ rows, address, isUsed, onDeleted, ...table }: Listed) {
  const [usage, setUsage] = useState<Usage>("all");
  const sets = useSets();
  const { set, title, narrowed } = narrowedTo(address, rows, sets);
  if (rows.length === 0 && sets.length === 0 && (set || address === undefined)) {
    return <Note title={noTasks} />;
  }
  const inSets = setRows(
    rows.map(({ task }) => task.setId),
    sets,
  );
  return (
    <div className="grid grid-cols-1 @2xl:grid-cols-[190px_minmax(0,1fr)] @4xl:grid-cols-[240px_minmax(0,1fr)] items-start gap-3.5">
      <SetsPanel view="tasks" sets={inSets} total={rows.length} current={address} />
      <div className="flex min-w-0 flex-col gap-3.5">
        {usageSelect(usage, setUsage)}
        <section aria-label={title} className="flex flex-col gap-2">
          {address !== undefined && (
            <div className="flex flex-wrap items-center gap-2.5">
              <PanelTitle className="[overflow-wrap:anywhere]">{title}</PanelTitle>
              {set && setActions(set, { isUsed: narrowed.length > 0 || isUsed(set), onDeleted })}
            </div>
          )}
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

/** What can be done with a set, which is nothing with the default one. */
const setActions = ({ setId, name }: SetLabel, given: Pick<Parameters<typeof SetActions>[0], "isUsed" | "onDeleted">) =>
  setId !== null && <SetActions key={setId} set={{ setId, name }} {...given} />;

/** Whether it can be told which tasks are used so. What another task calls is known without the automations. */
const isKnown = (usage: Usage, areAutomationsRead: boolean) =>
  areAutomationsRead || usage === "all" || usage === "called";

const noTasks = "The workspace has no tasks.";

/** Those of the tasks of a set, or of all, that are used as the filter asks, or why none is shown. */
function tasksUsed(
  rows: readonly TaskRow[],
  { usage, set }: { readonly usage: Usage; readonly set: SetLabel | undefined },
  table: Pick<Listed, "marks" | "areAutomationsRead">,
) {
  if (!isKnown(usage, table.areAutomationsRead)) {
    return (
      <Note title="The automations are not read yet">Nothing tells until then which tasks an automation starts.</Note>
    );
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
  /** Whether the automations that start each were read. */
  readonly areAutomationsRead: boolean;
  /** Whether a published task or an automation is in a set, or can be as long as either is not read. */
  readonly isUsed: (set: SetLabel) => boolean;
}

/** The workspace's tasks beside all its sets, narrowed to a set and by how each is used. */
export function TaskList({ rows, set, ...read }: Props) {
  const title = useRef<HTMLHeadingElement>(null);
  const startSet = setAt(set, useSets())?.setId ?? null;
  return (
    <Page label="Tasks">
      <PageHeader
        title="Tasks"
        titleRef={title}
        actions={rows && <NewTask setId={startSet} taken={rows.map(({ task }) => task)} />}
      />
      <TaskReads />
      {rows && <Listed address={set} rows={rows} onDeleted={() => title.current?.focus()} {...read} />}
    </Page>
  );
}
