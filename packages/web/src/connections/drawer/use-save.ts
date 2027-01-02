import { useState } from "react";

import { useSay } from "../../controls/toast.js";
import { connectionHash } from "../../routes/hashes.js";
import { settings } from "../../saved/settings.js";
import { goFrom } from "../../automation/config/save.js";
import { type SaveEnd, unsavedText } from "../../automations/change/save-end.js";
import { useFaultFocus, useFormCommand } from "../../automations/change/use-form.js";
import type { LiveConnection } from "../entries.js";
import { connectionState, toldOf } from "../state.js";
import { askTools, tools } from "../tools.js";
import { addedText, listedText, savedText } from "../words.js";

import { type ConnectionForm, emptyForm, formFields, formOf } from "./form.js";
import { type ConnectionEnd, saveConnection } from "./save.js";

interface Ended {
  readonly name: string;
  readonly isNew: boolean;
  /** Whether the drawer is there still, and shows what was refused. */
  readonly isOpen: boolean;
  readonly say: ReturnType<typeof useSay>;
}

/** The toasts of an end: what came of it, and for a connection just added whether its tools could be listed. */
async function sayEnd(end: ConnectionEnd, { name, isNew, isOpen, say }: Ended) {
  if (!end.isSaved) {
    if (!isOpen) {
      say(unsavedText(end, "connection " + name), "info");
    }
    return;
  }
  say(isNew ? addedText(name) : savedText(name));
  if (isNew) {
    await sayListed(end, name, say);
  }
}

async function sayListed({ createdId }: ConnectionEnd, name: string, say: Ended["say"]) {
  await askTools();
  const now = settings.snapshot().value;
  const added = now?.connections.find(({ connectionId }) => connectionId === createdId);
  if (now && added) {
    const told = tools.snapshot();
    const count = toldOf(told, added.connectionId)?.tools.length ?? 0;
    say(listedText(name, connectionState(added, now, told), count, added.auth?.secret));
  }
}

interface ConnectionSave {
  readonly form: ConnectionForm;
  readonly setForm: (form: ConnectionForm) => void;
  /** What came of the last attempt. */
  readonly end: SaveEnd<LiveConnection>;
  /** What the form is saved over. */
  readonly opened: LiveConnection | undefined;
  /** The command that saves it. */
  readonly action: string;
  readonly save: () => void;
  /** Go on with what the server has. */
  readonly load: (stored: LiveConnection) => void;
}

/**
 * The drawer's form and saving it, over the connection as it was `first` opened or as a new one. What is refused stands
 * at its field, the first of which takes the focus, or by the buttons. Once saved the drawer closes with a toast, and a
 * new connection opens the list with a second toast.
 */
export function useConnectionSave(first: LiveConnection | undefined, onClose: () => void): ConnectionSave {
  const say = useSay();
  const { action, mounted, send } = useFormCommand("connection");
  const [opened, setOpened] = useState(first);
  const [form, setForm] = useState(() => (first ? formOf(first) : emptyForm));
  const [end, setEnd] = useState<SaveEnd<LiveConnection>>({ errors: {} });
  useFaultFocus(end, formFields);
  const save = () => {
    const from = location.hash;
    void send(() => saveConnection(form, opened, action)).then(ended => {
      setEnd(ended);
      void sayEnd(ended, { name: form.name, isNew: !opened, isOpen: mounted.current, say });
      if (ended.isSaved && mounted.current) {
        onClose();
      }
      if (ended.isSaved && !opened) {
        goFrom(from, connectionHash());
      }
    });
  };
  const load = (stored: LiveConnection) => {
    setOpened(stored);
    setForm(formOf(stored));
    setEnd({ errors: {} });
  };
  return { form, setForm, end, opened, action, save, load };
}
