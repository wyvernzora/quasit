import { useEffect, useState } from "react";

import { fieldId } from "../../controls/field-id.js";
import { useSay } from "../../controls/toast.js";
import type { ConnectionReads } from "../use-reads.js";
import { useMounted } from "../../reads/use-mounted.js";
import type { SettingsStore } from "../../settings/use-document.js";

import { openedOn } from "./place.js";
import { saveOff, type shownOf } from "./settle.js";
import { finishSave } from "./save-end.js";
import { startSave } from "./save.js";
import { emptyForm, type ConnectionForm, formOf } from "./form.js";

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
  const view = { setBusy, setForm, setLast, setFocus };
  const save = () => {
    const from = location.hash;
    setBusy(true);
    void startSave({ settings, reads }, form, opened).then(result => {
      finishSave(result, { form, from, mounted, onClose, say, reads, view });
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
