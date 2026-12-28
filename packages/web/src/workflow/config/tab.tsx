import { folderOptions } from "../../workflows/folders.js";
import type { ContractsAnswer } from "../../tasks/may-call.js";
import { Panel } from "../../controls/panel.js";
import type { Workflow } from "../../settings/document.js";
import type { SettingsStore } from "../../settings/use-document.js";

import { ConfigBasics } from "./basics.js";
import { ConfigFooter } from "./footer.js";
import { ConfigInputs } from "./inputs.js";
import { TriggerFieldset } from "./trigger-fieldset.js";
import { useFormSave } from "./use-save.js";
import { storedInput, storedSettings, type WorkflowForm } from "./form.js";
import { inputFields, inputOf, pollable, settingsFields, startable } from "./schema.js";

interface Props {
  /** The workflow saved, none for a new one. */
  readonly base: Workflow | undefined;
  /** The form, kept by the page so that switching tabs keeps what was typed. */
  readonly form: WorkflowForm;
  /** Keep the form as edited, or with `undefined` start again from the workflow as stored. */
  readonly onForm: (form: WorkflowForm | undefined) => void;
  /** Drop the form once it is saved, unless what is kept is another one by then. */
  readonly onSaved: (form: WorkflowForm) => void;
  readonly contracts: ContractsAnswer;
  readonly settings: SettingsStore;
}

const withCurrent = (names: readonly string[], current: string) =>
  current === "" || names.includes(current) ? names : [...names, current];

/**
 * A workflow's Configuration tab: its form, saved over the settings document, which applies it at once, its controls
 * disabled while the settings are read or written so that nothing typed then is lost.
 */
export function WorkflowConfig({ base, form, onForm, onSaved, contracts, settings }: Props) {
  const input = inputFields(contracts, form.task, storedInput(form));
  const poll = form.kind === "poll" ? settingsFields(contracts, form.source, storedSettings(form)) : [];
  const fields = { input, settings: poll };
  const listed = {
    task: inputOf(contracts, form.task) !== undefined,
    source: inputOf(contracts, form.source) !== undefined,
  };
  const keys = ["name", "folder", "task", "source", "every", "cron", "zone"]
    .concat(poll?.length === 0 ? [] : ["with", ...(poll ?? []).map(field => "with/" + field.name)])
    .concat(["input", ...(input ?? []).map(field => "input/" + field.name)]);
  const change = (next: Partial<WorkflowForm>) => {
    onForm({ ...form, ...next });
  };
  const saving = useFormSave(settings, { form, fields, keys, base, onForm, onSaved });
  const { errors } = saving;
  return (
    <Panel aria-label="Configuration" className="max-w-[900px] gap-4">
      <fieldset disabled={saving.disabled} className="contents">
        <ConfigBasics
          form={form}
          errors={errors}
          folders={folderOptions(settings.state.answer?.settings.workflows ?? [], form.base.folder ?? "")}
          tasks={withCurrent(startable(contracts), form.task)}
          onChange={change}
        />
        <TriggerFieldset
          form={form}
          sources={withCurrent(pollable(contracts), form.source)}
          errors={errors}
          onChange={change}
        />
        <ConfigInputs form={form} fields={fields} listed={listed} errors={errors} onChange={change} />
        <ConfigFooter base={base} name={form.base.name} settings={settings} saving={saving} />
      </fieldset>
    </Panel>
  );
}
