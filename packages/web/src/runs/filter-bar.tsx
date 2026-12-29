import type { RunFilters, StartedBy } from "./query.js";
import { filterStatuses, statusLook } from "./status.js";
import { Field } from "./filter-field.js";

interface Props {
  readonly filters: RunFilters;
  readonly onChange: (change: Partial<RunFilters>) => void;
  /** The workflows to choose from, by ID and name. */
  readonly workflows: readonly { readonly id: string; readonly name: string }[];
  /** The tasks to choose from by name, or none when the list is locked to one task. */
  readonly tasks?: readonly string[];
}

const startedBy: readonly (readonly [StartedBy, string])[] = [
  ["all", "Anything"],
  ["notest", "Not tests"],
  ["test", "Tests only"],
  ["hand", "By hand"],
];

function taskField(value: string, tasks: readonly string[], onChange: Props["onChange"]) {
  return (
    <Field
      label="Task"
      name="task"
      value={value}
      options={[["", "Any task"], ...tasks.map(name => [name, name] as const)]}
      onChange={task => {
        onChange({ task });
      }}
    />
  );
}

/** The run list's filters as the design lays them out: Workflow, Task unless the list is one task's, Status, Started by. */
export function RunFilterBar({ filters, onChange, workflows, tasks }: Props) {
  return (
    <div className="flex flex-wrap items-center gap-3.5">
      <Field
        label="Workflow"
        name="workflow"
        value={filters.workflow}
        options={[["", "Any workflow"], ...workflows.map(({ id, name }) => [id, name] as const)]}
        onChange={workflow => {
          onChange({ workflow });
        }}
      />
      {tasks && taskField(filters.task, tasks, onChange)}
      <Field
        label="Status"
        name="status"
        value={filters.status}
        options={[["", "Any status"], ...filterStatuses.map(status => [status, statusLook(status).word] as const)]}
        onChange={status => {
          onChange({ status: status as RunFilters["status"] });
        }}
      />
      <Field
        label="Started by"
        name="startedBy"
        value={filters.startedBy}
        options={startedBy}
        onChange={value => {
          onChange({ startedBy: value as StartedBy });
        }}
      />
    </div>
  );
}
