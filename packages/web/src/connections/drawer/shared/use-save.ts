import { useState } from "react";

import { useSay } from "../../../controls/toast.js";
import { type SaveEnd, unsavedText } from "../../../automations/change/save-end.js";
import { useFaultFocus, useFormCommand } from "../../../automations/change/use-form.js";

import type { EntryEnd } from "./save.js";

/** What the drawer of one kind of entry does with its form. */
export interface EntryKind<Form, Entry> {
  /** As in "connection mail". */
  readonly kind: string;
  /** The form of an entry as it is, or of a new one. */
  readonly formOf: (stored?: Entry) => Form;
  readonly nameOf: (form: Form) => string;
  /** The keys of its fields that can be at fault, in the order they are drawn. */
  readonly fieldsOf: (form: Form) => readonly string[];
  readonly save: (form: Form, opened: Entry | undefined, action: string) => Promise<EntryEnd<Entry>>;
  /** Hears of what was saved, and at which address the save began. */
  readonly onSaved: (saved: Saved<Entry>) => void;
}

interface Saved<Entry> {
  readonly end: EntryEnd<Entry>;
  readonly name: string;
  readonly isNew: boolean;
  readonly from: string;
  readonly say: ReturnType<typeof useSay>;
}

/**
 * The form of a drawer and saving it, over the entry as it was `first` opened or as a new one. What is refused stands at
 * its field, the first of which takes the focus, or by the buttons, or is a toast once the drawer is left. Once saved
 * the drawer closes. `load` goes on with what the server has.
 */
export function useEntrySave<Form, Entry>(
  entry: EntryKind<Form, Entry>,
  first: Entry | undefined,
  onClose: () => void,
) {
  const say = useSay();
  const { action, mounted, send } = useFormCommand(entry.kind);
  const [opened, setOpened] = useState(first);
  const [form, setForm] = useState(() => entry.formOf(first));
  const [end, setEnd] = useState<SaveEnd<Entry>>({ errors: {} });
  useFaultFocus(end, entry.fieldsOf(form));
  const save = () => {
    const from = location.hash;
    const name = entry.nameOf(form);
    void send(() => entry.save(form, opened, action)).then(ended => {
      setEnd(ended);
      if (ended.isSaved && mounted.current) {
        onClose();
      }
      if (ended.isSaved) {
        entry.onSaved({ end: ended, name, isNew: !opened, from, say });
      } else if (!mounted.current) {
        say(unsavedText(ended, entry.kind + " " + name), "info");
      }
    });
  };
  const load = (stored: Entry) => {
    setOpened(stored);
    setForm(entry.formOf(stored));
    setEnd({ errors: {} });
  };
  return { form, setForm, end, opened, action, save, load };
}
