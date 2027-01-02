import { ConsoleButton } from "../../controls/button.js";
import { FieldError } from "../../controls/form.js";
import { Panel } from "../../controls/panel.js";
import { drawnFields } from "../../schema-form/values.js";
import type { LiveTasks, LiveAutomation } from "../../automations/live/entries.js";

import { ConfigBasics } from "./basics.js";
import { ConfigFooter } from "./footer.js";
import { type FormFields, storedInput, storedSettings, type AutomationForm } from "./form.js";
import { ConfigInputs } from "./inputs.js";
import { inputFields, isPollable, isStartable, settingsFields, taskOptions } from "./schema.js";
import { TriggerFieldset } from "./trigger-fieldset.js";
import { useFormSave } from "./use-save.js";

interface Props {
  /** The automation as it is live, or nothing for a new one and one that is gone. */
  readonly stored: LiveAutomation | undefined;
  /** The form, kept by the page so that switching tabs keeps what was typed. */
  readonly form: AutomationForm;
  /** Keep the form as edited, or with `undefined` start again from the automation as stored. */
  readonly onForm: (form: AutomationForm | undefined) => void;
  /** Drop the form once it is saved, unless what is kept is another one by then. */
  readonly onSaved: (form: AutomationForm) => void;
  readonly tasks: LiveTasks;
}

/** The fields of the form by the schemas as they are published now. */
const newestFields = (form: AutomationForm, tasks: LiveTasks): FormFields => ({
  input: inputFields(tasks?.get(form.task), storedInput(form)),
  settings: form.kind === "poll" ? settingsFields(tasks?.get(form.source), storedSettings(form)) : [],
});

/** The keys of the fields in the order they are drawn. */
const keysOf = ({ input = [], settings }: FormFields) =>
  ["name", "set", "task", "source", "every", "cron", "zone"]
    .concat(settings?.length === 0 ? [] : ["with", ...(settings ?? []).map(field => "with/" + field.name)])
    .concat(["input", ...input.map(field => "input/" + field.name)]);

/**
 * An automation's Configuration tab: its form, which takes nothing while it is saved or deleted, so that nothing typed
 * is lost. Of an automation that is gone it is left to be read, and cannot be saved.
 */
export function AutomationConfig({ stored, form, onForm, onSaved, tasks }: Props) {
  const newest = newestFields(form, tasks);
  const typedSettings = form.kind === "poll" ? form.settings.get(form.source) : undefined;
  const fields = {
    input: drawnFields(form.inputs.get(form.task), newest.input),
    settings: drawnFields(typedSettings, newest.settings),
  };
  const isGone = !stored && form.base.automationId !== undefined;
  const saving = useFormSave({ form, fields, keys: keysOf(fields), isOn: stored?.enabled ?? true, onSaved });
  const shared = {
    ...{ form, tasks, errors: saving.end.errors },
    onChange: (next: Partial<AutomationForm>) => {
      onForm({ ...form, ...next });
    },
  };
  const drop = () => {
    onForm(undefined);
    saving.forget();
  };
  return (
    <Panel aria-label="Configuration" className="max-w-[900px] gap-4">
      {isGone && !saving.isDeleting && goneNote(form.base.name, drop)}
      <fieldset disabled={saving.busy} className="contents">
        <ConfigBasics {...shared} tasks={taskOptions(tasks, isStartable, form.task)} />
        <TriggerFieldset {...shared} sources={taskOptions(tasks, isPollable, form.source)} />
        <ConfigInputs {...shared} {...{ fields, newest }} />
      </fieldset>
      {!isGone && <ConfigFooter {...{ stored, form, fields, tasks, saving }} onLoad={drop} />}
    </Panel>
  );
}

const goneNote = (name: string, onDrop: () => void) => (
  <div role="alert" className="flex flex-wrap items-center gap-2.5">
    <FieldError>{name} was deleted on the server. What was typed here can still be copied.</FieldError>
    <ConsoleButton small onClick={onDrop}>
      Drop what was typed
    </ConsoleButton>
  </div>
);
