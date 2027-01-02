import { control, FormField, invalid } from "../../controls/form.js";
import { settings } from "../../saved/settings.js";
import { SetField } from "../../tasks/set-field.js";

import type { WorkflowForm } from "./form.js";
import type { taskOptions } from "./schema.js";

interface Props {
  readonly form: WorkflowForm;
  readonly errors: Readonly<Record<string, string>>;
  /** The tasks it can start. */
  readonly tasks: ReturnType<typeof taskOptions>;
  readonly onChange: (change: Partial<WorkflowForm>) => void;
}

/** The form's first fields: the workflow's name, its set, and the task it starts. */
export function ConfigBasics({ form, errors, tasks, onChange }: Props) {
  const workflows = settings.useSnapshot().value?.workflows ?? [];
  return (
    <>
      <FormField name="name" label="Name" error={errors.name}>
        <input
          {...invalid("name", errors.name)}
          value={form.name}
          type="text"
          className={control + " max-w-[420px]"}
          onChange={event => {
            onChange({ name: event.target.value });
          }}
        />
      </FormField>
      <SetField
        name="set"
        value={form.set}
        sets={workflows.map(({ set }) => set ?? "")}
        error={errors.set}
        onChange={set => {
          onChange({ set });
        }}
      />
      {taskField({ form, errors, tasks, onChange })}
    </>
  );
}

function taskField({ form, errors, tasks, onChange }: Props) {
  return (
    <FormField
      name="task"
      label="Task it starts"
      error={errors.task}
      help="Workflows always start the Published version of the task, so one that is only in the draft has to be published first."
    >
      <select
        {...invalid("task", errors.task)}
        className={control + " max-w-[420px]"}
        value={form.task}
        onChange={event => {
          onChange({ task: event.target.value });
        }}
      >
        {form.task === "" && <option value="">—</option>}
        {tasks.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </FormField>
  );
}
