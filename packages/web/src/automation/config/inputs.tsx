import { SchemaFieldset } from "../../schema-form/fieldset.js";
import { type LiveTasks, taskName } from "../../automations/live/entries.js";

import { sameJson } from "./conflict.js";
import { inputSchema, settingsSchema } from "./schema.js";
import { type FormFields, storedInput, storedSettings, type AutomationForm } from "./form.js";

interface Props {
  readonly form: AutomationForm;
  readonly fields: FormFields;
  /** What they would be if nothing was typed. */
  readonly newest: FormFields;
  readonly tasks: LiveTasks;
  readonly errors: Readonly<Record<string, string>>;
  readonly onChange: (change: Partial<AutomationForm>) => void;
}

const why = (isListed = false, what = "") =>
  (isListed
    ? "Its schema cannot be drawn as fields, so this is "
    : "The task’s schema is not known here, so this is ") +
  what +
  " as JSON. Leave it empty for none.";

/**
 * The values an automation gives: its poll's settings when its source declares any or it has some, and its fixed input,
 * each as fields, or as one JSON text when its schema cannot be drawn or is not known. Nothing can be typed before the task
 * that it is for is chosen.
 */
export function ConfigInputs({ form, fields, newest, tasks, errors, onChange }: Props) {
  const source = taskName(form.source, tasks);
  return (
    <>
      {form.source !== "" && (
        <SchemaFieldset
          legend="Poll settings"
          lead={source + "’s own settings. Every poll gets these values."}
          whole={why(tasks?.has(form.source), source + "’s settings")}
          name="with"
          {...{ fields: fields.settings, schema: settingsSchema(tasks?.get(form.source)) }}
          stored={storedSettings(form)}
          edits={form.settings.get(form.source)}
          isOld={tasks !== undefined && !sameJson(fields.settings, newest.settings)}
          errors={errors}
          onChange={edits => {
            onChange({ settings: new Map(form.settings).set(form.source, edits) });
          }}
        />
      )}
      {form.task !== "" && (
        <SchemaFieldset
          legend="Fixed input"
          lead={"A form made from " + taskName(form.task, tasks) + "’s input schema. Every run gets these values."}
          none="This task takes no fixed input."
          whole={why(tasks?.has(form.task), "the fixed input every run gets,")}
          name="input"
          {...{ fields: fields.input, schema: inputSchema(tasks?.get(form.task)) }}
          stored={storedInput(form)}
          edits={form.inputs.get(form.task)}
          isOld={tasks !== undefined && !sameJson(fields.input, newest.input)}
          errors={errors}
          onChange={edits => {
            onChange({ inputs: new Map(form.inputs).set(form.task, edits) });
          }}
        />
      )}
    </>
  );
}
