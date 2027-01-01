import { useEffect, useState } from "react";

import { fieldId } from "../../controls/field-id.js";
import { useSay } from "../../controls/toast.js";
import { useMounted } from "../../reads/use-mounted.js";
import { connectionHash } from "../../routes/hashes.js";
import { commandOf } from "../../saved/command.js";
import { connectionAt, settings } from "../../saved/settings.js";
import { goFrom } from "../../workflow/config/save.js";
import type { LiveConnection } from "../entries.js";
import { connectionState, toldOf } from "../state.js";
import { askTools, tools } from "../tools.js";
import { addedText, listedText, notKnownText, notSavedText, savedText } from "../words.js";

import { type ConnectionForm, emptyForm, formFields, formOf } from "./form.js";
import { saveConnection, type SaveEnd } from "./save.js";

interface Ended {
  readonly name: string;
  readonly isNew: boolean;
  /** Whether the drawer is there still, and shows what was refused. */
  readonly isOpen: boolean;
  readonly say: ReturnType<typeof useSay>;
}

/** The toasts of an end: what came of it, and for a connection just added whether its tools could be listed. */
async function sayEnd({ isSaved, isGivenUp }: SaveEnd, { name, isNew, isOpen, say }: Ended) {
  if (!isSaved) {
    if (!isOpen) {
      say(isGivenUp ? notKnownText(name) : notSavedText(name), "info");
    }
    return;
  }
  say(isNew ? addedText(name) : savedText(name));
  if (!isNew) {
    return;
  }
  await askTools();
  const now = settings.snapshot().value;
  const added = now && connectionAt(name, now);
  if (added) {
    const told = tools.snapshot();
    const count = toldOf(told, added.connectionId)?.tools.length ?? 0;
    say(listedText(name, connectionState(added, now, told), count));
  }
}

let openings = 0;

function nextAction() {
  openings += 1;
  return "connection/" + String(openings);
}

/** Once the drawer is left nobody can ask again. */
function giveUpUnknown(action: string) {
  const command = commandOf(action);
  if (command.state() === "unknown") {
    command.giveUp();
  }
}

/** The command of one opening of the drawer, given up once that is left and nobody knows what came of it. */
function useOwnCommand() {
  const [action] = useState(nextAction);
  const mounted = useMounted();
  useEffect(
    () => () => {
      giveUpUnknown(action);
    },
    [],
  );
  const send = async (form: ConnectionForm, opened: LiveConnection | undefined) => {
    const stop = commandOf(action).subscribe(() => {
      if (!mounted.current) {
        giveUpUnknown(action);
      }
    });
    const end = await saveConnection(form, opened, action);
    stop();
    return end;
  };
  return { action, mounted, send };
}

interface ConnectionSave {
  readonly form: ConnectionForm;
  readonly setForm: (form: ConnectionForm) => void;
  /** What came of the last attempt. */
  readonly end: SaveEnd;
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
  const { action, mounted, send } = useOwnCommand();
  const [opened, setOpened] = useState(first);
  const [form, setForm] = useState(() => (first ? formOf(first) : emptyForm));
  const [end, setEnd] = useState<SaveEnd>({ errors: {} });
  useEffect(() => {
    const faulty = formFields.find(key => key in end.errors);
    document.getElementById(fieldId(faulty ?? ""))?.focus();
  }, [end]);
  const save = () => {
    const from = location.hash;
    void send(form, opened).then(ended => {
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
