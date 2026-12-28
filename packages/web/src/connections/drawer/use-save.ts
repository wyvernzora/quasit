import { useEffect, useState } from "react";

import { connectionState } from "../state.js";
import { connectionTools } from "../entries.js";
import { listedText } from "../words.js";
import { fieldId } from "../../controls/field-id.js";
import { connectionHash } from "../../routes/hashes.js";
import { goFrom } from "../../workflow/config/save.js";
import { useSay } from "../../controls/toast.js";
import type { ConnectionReads } from "../use-reads.js";
import { useMounted } from "../../reads/use-mounted.js";
import type { SettingsStore } from "../../settings/use-document.js";

import { openedOn } from "./place.js";
import { completion, saveOff, settle, shownOf } from "./settle.js";
import { startSave } from "./save.js";
import { emptyForm, type ConnectionForm, formOf } from "./form.js";

const order = ["name", "url", "secret", "header"] as const;

/**
 * The drawer's form and saving it: a new connection, or the connection `editing` from the entry the form was opened
 * on. Errors go under their fields, the first taking the focus, and a refusal by the buttons; a save whose end is not
 * known turns Save off until the drawer is closed. Once saved the drawer closes with a toast, and a new connection
 * opens the list with a second toast once its tools are listed.
 */
export function useConnectionSave(
  settings: SettingsStore,
  reads: ConnectionReads,
  editing: string | undefined,
  onClose: () => void,
) {
  const say = useSay();
  const [opened] = useState(() => openedOn(settings.state.answer?.settings, editing));
  const [form, setForm] = useState<ConnectionForm>(() => (opened ? formOf(opened.name, opened.entry) : emptyForm));
  const [last, setLast] = useState<ReturnType<typeof shownOf>>();
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState({ key: "", times: 0 });
  useEffect(() => document.getElementById(fieldId(focus.key))?.focus(), [focus]);
  const mounted = useMounted();
  const listed = (name: string) =>
    void reads.refresh().then(({ settings: read, contracts }) => {
      if (!("data" in contracts)) {
        return;
      }
      const problems = read && "answer" in read ? read.answer.problems : [];
      const state = connectionState(name, problems, contracts.data, false);
      say(listedText(name, state, connectionTools(contracts.data, name).length));
    });
  const save = () => {
    const at = location.hash;
    setBusy(true);
    void startSave({ settings, reads }, form, opened).then(result => {
      const next = settle(form, result);
      const done = completion(next, mounted.current, form.name);
      if (done.settles) {
        setBusy(false);
        setForm(next.form);
        setLast(shownOf(next));
        const first = order.find(key => key in next.errors);
        if (first) {
          setFocus(previous => ({ key: first, times: previous.times + 1 }));
        }
      }
      if (done.closes) {
        onClose();
      }
      if (done.toast !== undefined) {
        say(done.toast);
      }
      if (!("added" in result && result.added)) {
        return;
      }
      goFrom(at, connectionHash());
      listed(form.name);
    });
  };
  return {
    form,
    setForm,
    errors: last?.errors ?? {},
    refused: last?.refused,
    opened,
    saving: busy,
    busy: saveOff(last, busy || settings.state.busy !== undefined),
    save,
  };
}
