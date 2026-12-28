import { useEffect, useState } from "react";

import { fieldId } from "../../controls/field-id.js";
import { workflowHash } from "../../routes/hashes.js";
import type { Workflow } from "../../settings/document.js";
import { useSay } from "../../controls/toast.js";
import type { SettingsStore } from "../../settings/use-document.js";
import { rereadText } from "../../workflows/actions.js";

import { createdText, savedText } from "./drafts.js";
import type { FormFields, WorkflowForm } from "./form.js";
import { goFrom, saveForm } from "./save.js";

const clock = { hour: "2-digit", minute: "2-digit" } as const;

/** What a refused write said the second time the settings changed under it. */
const againText = "The settings changed again while this was saved. Save again.";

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

export function useFormSave(
  settings: SettingsStore,
  form: WorkflowForm,
  { fields, keys, base }: { fields: FormFields; keys: readonly string[]; base: Workflow | undefined },
  onForm: (form: WorkflowForm | undefined) => void,
  onSaved: (form: WorkflowForm) => void,
) {
  const say = useSay();
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [refused, setRefused] = useState<string>();
  const [saved, setSaved] = useState<string>();
  const [conflict, setConflict] = useState<"changed" | "gone">();
  /** The version a write was refused over, while the store reads the settings again. */
  const [waiting, setWaiting] = useState<number>();
  const [focus, setFocus] = useState({ key: "", times: 0 });
  useEffect(() => document.getElementById(fieldId(focus.key))?.focus(), [focus]);
  const save = (retried = false) => {
    const sent = location.hash;
    void saveForm(settings, form, fields, base, keys).then(result => {
      setRefused("refused" in result ? result.refused : undefined);
      setErrors("errors" in result ? result.errors : {});
      setConflict("conflict" in result ? result.conflict : undefined);
      if ("reread" in result) {
        if (retried) setRefused(againText);
        else setWaiting(result.reread);
      }
      if ("unanswered" in result) {
        say(rereadText, "info");
        if (result.unanswered) onSaved(form);
        if (result.unanswered && !base) goFrom(sent, workflowHash(result.unanswered.id, "config"));
      }
      const first = keys.find(key => "errors" in result && key in result.errors);
      if (first) setFocus(previous => ({ key: first, times: previous.times + 1 }));
      if (!("saved" in result)) {
        setSaved(undefined);
        return;
      }
      setSaved("Saved at " + new Date().toLocaleTimeString("en-GB", clock) + ". Applied at once.");
      onSaved(form);
      if (base) say(savedText(result.saved));
      else {
        goFrom(sent, workflowHash(result.id, "config"));
        say(createdText(result.saved.name));
      }
    });
  };
  const { answer, busy, error } = settings.state;
  useEffect(() => {
    if (waiting === undefined || busy !== undefined) return;
    setWaiting(undefined);
    if (answer !== undefined && answer.version !== waiting) save(true);
    else setRefused("The settings could not be read again" + (error === undefined ? "." : ": " + error));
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
