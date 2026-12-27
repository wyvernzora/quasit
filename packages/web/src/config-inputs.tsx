import { SchemaFieldset } from "./schema-fieldset.js";
import { shortName } from "./task-sets.js";
import type { FormFields, WorkflowForm } from "./workflow-form.js";

interface Props {
  readonly form: WorkflowForm;
  readonly fields: FormFields;
  readonly errors: Readonly<Record<string, string>>;
  readonly onChange: (change: Partial<WorkflowForm>) => void;
}

/**
 * The values a workflow gives: its poll's settings when its source declares any, and its fixed input, kept as it is
 * for a task the server does not list.
 */
export function ConfigInputs({ form, fields, errors, onChange }: Props) {
  return (
    <>
      <SchemaFieldset
        legend="Poll settings"
        lead={shortName(form.source) + "’s own settings. Every poll gets these values."}
        name="with"
        fields={fields.settings ?? []}
        values={form.settings}
        errors={errors}
        onChange={values => {
          onChange({ settings: values });
        }}
      />
      <SchemaFieldset
        legend="Fixed input"
        lead={"A form made from " + shortName(form.task) + "’s input schema. Every run gets these values."}
        none={
          fields.input
            ? "This task takes no fixed input."
            : "The server lists no such task, so its input is kept as it is."
        }
        name="input"
        fields={fields.input ?? []}
        values={form.input}
        errors={errors}
        onChange={values => {
          onChange({ input: values });
        }}
      />
    </>
  );
}
