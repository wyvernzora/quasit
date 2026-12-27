import { useEffect, useState } from "react";

import { ConfigBasics } from "./config-basics.js";
import { ConfigFooter } from "./config-footer.js";
import { ConfigInputs } from "./config-inputs.js";
import { folderOptions } from "./folders.js";
import { fieldId } from "./form-controls.js";
import type { ContractsAnswer } from "./may-call.js";
import { Panel } from "./panel.js";
import { workflowHash } from "./route.js";
import type { Workflow } from "./settings.js";
import { useSay } from "./toast.js";
import { TriggerFieldset } from "./trigger-fieldset.js";
import type { SettingsStore } from "./use-settings.js";
import { createdText, savedText } from "./workflow-drafts.js";
import type { WorkflowForm } from "./workflow-form.js";
import { goFrom, saveForm } from "./workflow-save.js";
import { inputFields, pollable, settingsFields, startable } from "./workflow-schema.js";

interface Props {
  /** The workflow saved, none for a new one. */
  readonly base: Workflow | undefined;
  readonly initial: WorkflowForm;
  readonly contracts: ContractsAnswer;
  readonly settings: SettingsStore;
}

const clock = { hour: "2-digit", minute: "2-digit" } as const;
const withCurrent = (names: readonly string[], current: string) =>
  current === "" || names.includes(current) ? names : [...names, current];

/** A workflow's Configuration tab: its form, saved over the settings document, which applies it at once. */
export function WorkflowConfig({ base, initial, contracts, settings }: Props) {
  const say = useSay();
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [refused, setRefused] = useState<string>();
  const [saved, setSaved] = useState<string>();
  const [focus, setFocus] = useState({ key: "", times: 0 });
  useEffect(() => document.getElementById(fieldId(focus.key))?.focus(), [focus]);
  const input = inputFields(contracts, form.task);
  const poll = form.kind === "poll" ? settingsFields(contracts, form.source) : [];
  const fields = { input, settings: poll };
  const keys = ["name", "folder", "task", "source", "every", "cron", "zone"]
    .concat(poll?.length ? ["with", ...poll.map(field => "with/" + field.name)] : [])
    .concat(input ? ["input", ...input.map(field => "input/" + field.name)] : []);
  const change = (next: Partial<WorkflowForm>) => {
    setForm({ ...form, ...next });
  };
  const save = () => {
    const sent = location.hash;
    void saveForm(settings, form, fields, base, keys).then(result => {
      setRefused("refused" in result ? result.refused : undefined);
      setErrors("errors" in result ? result.errors : {});
      const first = keys.find(key => "errors" in result && key in result.errors);
      if (first) setFocus(previous => ({ key: first, times: previous.times + 1 }));
      if (!("saved" in result)) return;
      setSaved("Saved at " + new Date().toLocaleTimeString("en-GB", clock) + ". Applied at once.");
      if (base) say(savedText(result.saved));
      else {
        goFrom(sent, workflowHash(result.id, "config"));
        say(createdText(result.saved.name));
      }
    });
  };
  return (
    <Panel aria-label="Configuration" className="max-w-[900px] gap-4">
      <ConfigBasics
        form={form}
        errors={errors}
        folders={folderOptions(settings.state.answer?.settings.workflows ?? [], initial.folder)}
        tasks={withCurrent(startable(contracts), form.task)}
        onChange={change}
      />
      <TriggerFieldset
        form={form}
        sources={withCurrent(pollable(contracts), form.source)}
        errors={errors}
        onChange={change}
      />
      <ConfigInputs form={form} fields={fields} errors={errors} onChange={change} />
      <ConfigFooter base={base} settings={settings} saved={saved} refused={refused} onSave={save} />
    </Panel>
  );
}
