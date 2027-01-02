import { useState } from "react";

import { useSay } from "../../controls/toast.js";
import { automationHash } from "../../routes/hashes.js";
import { live } from "../../saved/members.js";
import { useIsChanging } from "../../automations/change/entry.js";
import { unsavedText } from "../../automations/change/save-end.js";
import { formAction, useFaultFocus, useFormCommand } from "../../automations/change/use-form.js";

import { createdText, savedText } from "./drafts.js";
import { type FormFields, type AutomationForm, automationOf } from "./form.js";
import { goFrom, saveForm, type AutomationEnd } from "./save.js";

interface Saving {
  readonly form: AutomationForm;
  readonly fields: FormFields;
  /** The fields in the order they are drawn, the first at fault of which takes the focus. */
  readonly keys: readonly string[];
  /** Whether the automation is live once it is saved. */
  readonly isOn: boolean;
  /** Told the form that is saved, which is to be dropped if it is still the one held. */
  readonly onSaved: (form: AutomationForm) => void;
}

const clock = { hour: "2-digit", minute: "2-digit" } as const;

/**
 * An automation's form as it is saved, and what came of the last attempt, which a toast tells once the form is left.
 */
export function useFormSave({ form, fields, keys, isOn, onSaved }: Saving) {
  const say = useSay();
  const { automationId } = form.base;
  const { action, mounted, send } = useFormCommand("automation", automationId);
  const [end, setEnd] = useState<AutomationEnd & { readonly line?: string }>({ errors: {} });
  useFaultFocus(end, keys);
  const settle = (ended: AutomationEnd, from: string) => {
    if (ended.isSaved) {
      onSaved(form);
      const tasks = live.snapshot().value?.tasks;
      const { automation } = automationOf(form, fields);
      say(automationId === undefined ? createdText(form.name) : savedText(automation, tasks, ended.isOn === true));
    } else if (!mounted.current) {
      say(unsavedText(ended, "automation " + form.name), "info");
    }
    if (ended.createdId !== undefined) {
      goFrom(from, automationHash(ended.createdId, "config"), mounted.current);
    }
  };
  const save = async () => {
    const from = location.hash;
    const ended = await send(() => saveForm(form, fields, { action, isOn }));
    const at = new Date().toLocaleTimeString("en-GB", clock);
    setEnd({ ...ended, ...(ended.isSaved && { line: "Saved at " + at + ". Applied at once." }) });
    settle(ended, from);
  };
  const forget = () => {
    setEnd({ errors: {} });
  };
  const isSaving = useIsChanging(action);
  const isDeleting = useIsChanging(formAction("delete", automationId ?? ""));
  return { action, end, save, forget, isDeleting, busy: isSaving || isDeleting };
}

export type FormSave = ReturnType<typeof useFormSave>;
