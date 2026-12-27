import type { RunFilters, StartedBy } from "./run-query.js";
import { filterStatuses, statusLook } from "./run-status.js";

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

const field =
  "min-h-[34px] rounded-md border border-input bg-card px-[9px] py-1 font-normal focus-visible:outline-solid";

interface FieldProps {
  readonly label: string;
  readonly name: string;
  readonly value: string;
  readonly options: readonly (readonly [string, string])[];
  readonly onChange: (value: string) => void;
}

function Field({ label, name, value, options, onChange }: FieldProps) {
  return (
    <label className="flex items-center gap-[7px] font-semibold">
      {label}
      <select
        name={name}
        className={field}
        value={value}
        onChange={event => {
          onChange(event.target.value);
        }}
      >
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </label>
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
      {tasks && (
        <Field
          label="Task"
          name="task"
          value={filters.task}
          options={[["", "Any task"], ...tasks.map(name => [name, name] as const)]}
          onChange={task => {
            onChange({ task });
          }}
        />
      )}
      <Field
        label="Status"
        name="status"
        value={filters.status}
        options={[["", "Any status"], ...filterStatuses.map(status => [status, statusLook(status).word] as const)]}
        onChange={status => {
          onChange({ status });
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
