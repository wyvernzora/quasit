import { useState } from "react";

import { Button } from "./components/ui/button.js";
import { Input } from "./components/ui/input.js";
import { shows, type TaskRow, type Usage } from "./tasks.js";
import { TaskTable } from "./task-table.js";
import { TextLink } from "./text-link.js";

const usages: readonly { readonly value: Usage; readonly label: string }[] = [
  { value: "all", label: "All" },
  { value: "started", label: "Started by a workflow" },
  { value: "called", label: "Called by another task" },
  { value: "unused", label: "Unused" },
];

interface Props {
  /** The rows once the tasks are read. */
  readonly rows: readonly TaskRow[] | undefined;
  /** The server's refusal to list the tasks. */
  readonly error: string | undefined;
  /** Why the workflows that start each task are not shown, when they could not be read. */
  readonly settingsError: string | undefined;
}

/** The workspace's tasks, narrowed by a piece of the name and by how each is used, with a count of those shown. */
export function TaskList({ rows, error, settingsError }: Props) {
  const [text, setText] = useState("");
  const [usage, setUsage] = useState<Usage>("all");
  const shown = rows?.filter(row => shows(row, text, usage));
  return (
    <section className="flex flex-col gap-4 p-6" aria-labelledby="tasks-title">
      <h1 id="tasks-title" className="text-2xl font-semibold">
        Tasks
      </h1>
      <div className="flex flex-wrap items-center gap-3">
        <Input
          type="search"
          name="filter"
          aria-label="Filter by name"
          placeholder="Filter by name"
          className="w-64"
          value={text}
          onChange={event => {
            setText(event.target.value);
          }}
        />
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
          {usages.map(({ value, label }) => (
            <Button
              key={value}
              size="sm"
              variant={value === usage ? "secondary" : "ghost"}
              aria-pressed={value === usage}
              className="m-0"
              onClick={() => {
                setUsage(value);
              }}
            >
              {label}
            </Button>
          ))}
        </div>
        {rows && shown && (
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {shown.length} of {rows.length} {rows.length === 1 ? "task" : "tasks"}
          </span>
        )}
        <TextLink href="#files" className="ml-auto text-sm">
          All files
        </TextLink>
      </div>
      {settingsError && (
        <p className="text-sm text-muted-foreground">The workflows could not be read: {settingsError}</p>
      )}
      {error !== undefined ? (
        <div role="alert" className="rounded-md border border-destructive/50 p-4 text-sm">
          <p className="font-medium text-destructive">The tasks could not be read: {error}</p>
          <p className="text-muted-foreground">The problems button in the header lists what the server reports.</p>
        </div>
      ) : rows === undefined ? (
        <p className="text-sm text-muted-foreground">Reading the tasks…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">The workspace has no tasks.</p>
      ) : shown?.length === 0 ? (
        <p className="text-sm text-muted-foreground">No task matches.</p>
      ) : (
        <TaskTable rows={shown ?? []} />
      )}
    </section>
  );
}
