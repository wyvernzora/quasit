import { useState } from "react";

import { useSay } from "../../controls/toast.js";
import { workflowHash } from "../../routes/hashes.js";
import { live } from "../../saved/members.js";
import { useIsChanging } from "../../workflows/change/entry.js";
import { unsavedText } from "../../workflows/change/save-end.js";
import { formAction, useFaultFocus, useFormCommand } from "../../workflows/change/use-form.js";

import { createdText, savedText } from "./drafts.js";
import { type FormFields, type WorkflowForm, workflowOf } from "./form.js";
import { goFrom, saveForm, type WorkflowEnd } from "./save.js";

interface Saving {
  readonly form: WorkflowForm;
  readonly fields: FormFields;
  /** The fields in the order they are drawn, the first at fault of which takes the focus. */
  readonly keys: readonly string[];
  /** Whether the workflow is live once it is saved. */
  readonly isOn: boolean;
  /** Told the form that is saved, which is to be dropped if it is still the one held. */
  readonly onSaved: (form: WorkflowForm) => void;
}

const clock = { hour: "2-digit", minute: "2-digit" } as const;

/** A workflow's form as it is saved, and what came of the last attempt, which a toast tells once the form is left. */
export function useFormSave({ form, fields, keys, isOn, onSaved }: Saving) {
  const say = useSay();
  const { workflowId } = form.base;
  const { action, mounted, send } = useFormCommand("workflow", workflowId);
  const [end, setEnd] = useState<WorkflowEnd & { readonly line?: string }>({ errors: {} });
  useFaultFocus(end, keys);
  const settle = (ended: WorkflowEnd, from: string) => {
    if (ended.isSaved) {
      onSaved(form);
      const tasks = live.snapshot().value?.tasks;
      const { workflow } = workflowOf(form, fields);
      say(workflowId === undefined ? createdText(form.name) : savedText(workflow, tasks, ended.isOn === true));
    } else if (!mounted.current) {
      say(unsavedText(ended, "workflow " + form.name), "info");
    }
    if (ended.createdId !== undefined) {
      goFrom(from, workflowHash(ended.createdId, "config"), mounted.current);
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
  const isDeleting = useIsChanging(formAction("delete", workflowId ?? ""));
  return { action, end, save, forget, isDeleting, busy: isSaving || isDeleting };
}

export type FormSave = ReturnType<typeof useFormSave>;
