import { SchemaFieldset } from "../../schema-form/fieldset.js";
import { shortName } from "../../tasks/sets.js";

import { type FormFields, storedInput, storedSettings, type WorkflowForm } from "./form.js";

interface Props {
  readonly form: WorkflowForm;
  readonly fields: FormFields;
  /** Whether the contracts list the task and the source, so that a JSON text says why it is one. */
  readonly listed: { readonly task: boolean; readonly source: boolean };
  readonly errors: Readonly<Record<string, string>>;
  readonly onChange: (change: Partial<WorkflowForm>) => void;
}

const why = (listed: boolean, what: string) =>
  (listed ? "Its schema cannot be drawn as fields, so this is " : "The server lists no such task, so this is ") +
  what +
  " as JSON. Leave it empty for none.";

/**
 * The values a workflow gives: its poll's settings when its source declares any or it has some, and its fixed input,
 * each as fields, or as one JSON text when its schema cannot be drawn or the server does not list the task.
 */
export function ConfigInputs({ form, fields, listed, errors, onChange }: Props) {
  return (
    <>
      <SchemaFieldset
        legend="Poll settings"
        lead={shortName(form.source) + "’s own settings. Every poll gets these values."}
        whole={why(listed.source, shortName(form.source) + "’s settings")}
        name="with"
        fields={fields.settings}
        stored={storedSettings(form)}
        edits={form.settings}
        errors={errors}
        onChange={settings => {
          onChange({ settings });
        }}
      />
      <SchemaFieldset
        legend="Fixed input"
        lead={"A form made from " + shortName(form.task) + "’s input schema. Every run gets these values."}
        none="This task takes no fixed input."
        whole={why(listed.task, "the fixed input every run gets,")}
        name="input"
        fields={fields.input}
        stored={storedInput(form)}
        edits={form.input}
        errors={errors}
        onChange={input => {
          onChange({ input });
        }}
      />
    </>
  );
}
