import { folderLabel } from "../../workflows/folders.js";
import { control, FormField, invalid } from "../../controls/form.js";

import { withTask } from "./drafts.js";
import type { WorkflowForm } from "./form.js";

interface Props {
  readonly form: WorkflowForm;
  readonly errors: Readonly<Record<string, string>>;
  /** The folders it can be filed in, "" for unsorted. */
  readonly folders: readonly string[];
  /** The tasks it can start. */
  readonly tasks: readonly string[];
  readonly onChange: (change: Partial<WorkflowForm>) => void;
}

/**
 * The form's first fields: the workflow's name, its folder, and the task it starts, whose change shows the input
 * typed for that task, none at first.
 */
export function ConfigBasics({ form, errors, folders, tasks, onChange }: Props) {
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
      {folderField({ form, errors, folders, onChange })}
      {taskField({ form, errors, tasks, onChange })}
    </>
  );
}

function folderField({ form, errors, folders, onChange }: Omit<Props, "tasks">) {
  return (
    <FormField
      name="folder"
      label="Folder"
      error={errors.folder}
      help="Folders only organise the list. Moving a workflow applies when you save."
    >
      <select
        {...invalid("folder", errors.folder)}
        className={control + " max-w-[420px] font-mono text-[12.5px]"}
        value={form.folder}
        onChange={event => {
          onChange({ folder: event.target.value });
        }}
      >
        {folders.map(folder => (
          <option key={folder} value={folder}>
            {folderLabel(folder)}
          </option>
        ))}
      </select>
    </FormField>
  );
}

function taskField({ form, errors, tasks, onChange }: Omit<Props, "folders">) {
  return (
    <FormField
      name="task"
      label="Task it starts"
      error={errors.task}
      help="Workflows always start the Published version of the task."
    >
      <select
        {...invalid("task", errors.task)}
        className={control + " max-w-[420px]"}
        value={form.task}
        onChange={event => {
          onChange(withTask(form, event.target.value));
        }}
      >
        {tasks.map(task => (
          <option key={task}>{task}</option>
        ))}
      </select>
    </FormField>
  );
}
