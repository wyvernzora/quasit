import { useEffect, useState } from "react";

import { fieldId } from "../../controls/field-id.js";
import { useSay } from "../../controls/toast.js";
import type { SettingsStore } from "../../settings/use-document.js";

import type { WorkflowForm } from "./form.js";
import { type SaveRequest, saveForm } from "./save.js";
import { settleSave } from "./settle-save.js";

/**
 * Saving a workflow's form, and what came of it: errors under fields, which take the focus; a refusal; when it was
 * saved; or that the workflow changed or went on the server. A write refused `409` waits for the store to read the
 * settings again and saves once more, unless the workflow itself changed there, so that only what others changed
 * elsewhere in the document is kept beside the edits. A stored write drops the draft only if it still holds the form
 * that was sent, so that edits of another workflow typed meanwhile stay. A write the server did not answer settles
 * once the store has read the settings again: when they hold what was sent, the draft is dropped as for a stored
 * write, so that the form stands on the stored workflow; otherwise what was typed stays to be saved again. The form
 * is `disabled` while the store, which outlives the tab, has a request in flight, or while a refused write waits for
 * its reread and retry, so that nothing is typed between the click and what is stored.
 */
export type FormSave = ReturnType<typeof useFormSave>;

export function useFormSave(settings: SettingsStore, { form, fields, keys, base, onForm, onSaved }: FormSaveOptions) {
  const say = useSay();
  const results = useSaveResults();
  const { errors, refused, saved, conflict, setRefused, setConflict } = results;
  /** The version a write was refused over, while the store reads the settings again. */
  const [waiting, setWaiting] = useState<number>();
  const setFocus = useFieldFocus();
  const save = (retried = false) => {
    const sent = location.hash;
    void saveForm(settings, { form, fields, base, keys }).then(result => {
      settleSave(result, { ...results, setWaiting, setFocus, retried, sent, say, onSaved, form, base, keys });
    });
  };
  const { answer, busy, error } = settings.state;
  useEffect(() => {
    if (waiting === undefined || busy !== undefined) {
      return;
    }
    setWaiting(undefined);
    if (answer !== undefined && answer.version !== waiting) {
      save(true);
    } else {
      setRefused("The settings could not be read again" + (error === undefined ? "." : ": " + error));
    }
  }, [waiting, answer, busy]);
  /** Drop the edits for the workflow as the server now stores it. */
  const load = () => {
    setConflict(undefined);
    onForm(undefined);
  };
  return {
    errors,
    refused,
    saved,
    conflict,
    disabled: busy !== undefined || waiting !== undefined,
    save: () => {
      save();
    },
    load,
  };
}

/** What the form saves, and what it is told when the edits are dropped or stored. */
export interface FormSaveOptions extends SaveRequest {
  readonly onForm: (form: WorkflowForm | undefined) => void;
  readonly onSaved: (form: WorkflowForm) => void;
}

/** What came of the last save: errors under fields, a refusal, when it was saved, or a conflict. */
function useSaveResults() {
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [refused, setRefused] = useState<string>();
  const [saved, setSaved] = useState<string>();
  const [conflict, setConflict] = useState<"changed" | "gone">();
  return { errors, setErrors, refused, setRefused, saved, setSaved, conflict, setConflict };
}

/** Focuses the field a save first refused, again each time a save refuses one. */
function useFieldFocus() {
  const [focus, setFocus] = useState({ key: "", times: 0 });
  useEffect(() => document.getElementById(fieldId(focus.key))?.focus(), [focus]);
  return setFocus;
}
