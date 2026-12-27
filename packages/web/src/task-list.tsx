import { useState } from "react";

import { Input } from "./components/ui/input.js";
import { ConsoleButton } from "./console-button.js";
import { Page, PageHeader } from "./page-header.js";
import { Panel } from "./panel.js";
import { shows, type TaskRow, type Usage } from "./tasks.js";
import { TaskTable } from "./task-table.js";

const usages: readonly { readonly value: Usage; readonly label: string }[] = [
  { value: "all", label: "All tasks" },
  { value: "started", label: "Started by a workflow" },
  { value: "called", label: "Called by another task" },
  { value: "unused", label: "Unused" },
];

const field = "min-h-[34px] rounded-md border border-input bg-card px-[9px] py-1 focus-visible:outline-solid";

interface Props {
  /** The rows once the tasks are read. */
  readonly rows: readonly TaskRow[] | undefined;
  /** The server's refusal to list the tasks. */
  readonly error: string | undefined;
  /** Why the workflows that start each task are not shown, when they could not be read. */
  readonly settingsError: string | undefined;
}

/** What stands in for the table: a panel with a line in bold and, below it, what to do. */
function Note({ title, children }: { readonly title: string; readonly children?: string }) {
  return (
    <Panel role={children === undefined ? undefined : "alert"} className="items-start px-5 py-[22px]">
      <strong className="text-[16px]">{title}</strong>
      {children && <span className="max-w-[70ch] text-ink-2">{children}</span>}
    </Panel>
  );
}

/** The workspace's tasks, narrowed by a piece of the name and by how each is used, with a count of those shown. */
export function TaskList({ rows, error, settingsError }: Props) {
  const [text, setText] = useState("");
  const [usage, setUsage] = useState<Usage>("all");
  const shown = rows?.filter(row => shows(row, text, usage));
  return (
    <Page label="Tasks">
      <PageHeader
        title="Tasks"
        actions={
          <ConsoleButton asChild>
            <a href="#files">All files</a>
          </ConsoleButton>
        }
      />
      <div className="flex flex-wrap items-center gap-3.5">
        <Input
          type="search"
          name="filter"
          aria-label="Filter by name"
          placeholder="Filter by name"
          className={field + " h-auto w-64 shadow-none focus-visible:border-input focus-visible:ring-0 md:text-[14px]"}
          value={text}
          onChange={event => {
            setText(event.target.value);
          }}
        />
        <label className="flex items-center gap-[7px] font-semibold">
          Show
          <select
            name="usage"
            className={field + " font-normal"}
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
        {rows && shown && (
          <span className="text-[12.5px] text-muted-foreground" aria-live="polite">
            {shown.length} of {rows.length} {rows.length === 1 ? "task" : "tasks"}
          </span>
        )}
      </div>
      {settingsError && <p className="text-muted-foreground">The workflows could not be read: {settingsError}</p>}
      {error !== undefined ? (
        <Note title={"The tasks could not be read: " + error}>
          The problems button in the header lists what the server reports.
        </Note>
      ) : rows === undefined ? (
        <p className="text-muted-foreground">Reading the tasks…</p>
      ) : rows.length === 0 ? (
        <Note title="The workspace has no tasks." />
      ) : shown?.length === 0 ? (
        <Note title="No task matches." />
      ) : (
        <TaskTable rows={shown ?? []} />
      )}
    </Page>
  );
}
