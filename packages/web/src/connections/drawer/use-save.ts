import type { useSay } from "../../controls/toast.js";
import { connectionHash } from "../../routes/hashes.js";
import { settings } from "../../saved/settings.js";
import { goFrom } from "../../automation/config/save.js";
import type { LiveConnection } from "../entries.js";
import { connectionState, toldOf } from "../state.js";
import { askTools, tools } from "../tools.js";
import { addedText, listedText, savedText } from "../words.js";

import { type ConnectionForm, emptyForm, formFields, formOf } from "./form.js";
import { saveConnection } from "./save.js";
import type { EntryEnd } from "./shared/save.js";
import type { EntryKind } from "./shared/use-save.js";

/** Says whether the tools of a connection just added could be listed. */
async function sayListed({ createdId }: EntryEnd<LiveConnection>, name: string, say: ReturnType<typeof useSay>) {
  await askTools();
  const now = settings.snapshot().value;
  const added = now?.connections.find(({ connectionId }) => connectionId === createdId);
  if (now && added) {
    const told = tools.snapshot();
    const count = toldOf(told, added.connectionId)?.tools.length ?? 0;
    say(listedText(name, connectionState(added, now, told), count, added.auth?.secret));
  }
}

/** What its drawer does with the form. Once saved it says so, and a new connection opens the list with a second toast. */
export const connectionEntry: EntryKind<ConnectionForm, LiveConnection> = {
  kind: "connection",
  formOf: stored => (stored ? formOf(stored) : emptyForm),
  nameOf: ({ name }) => name,
  fieldsOf: () => formFields,
  save: saveConnection,
  onSaved: ({ end, name, isNew, from, say }) => {
    say(isNew ? addedText(name) : savedText(name));
    if (isNew) {
      void sayListed(end, name, say);
      goFrom(from, connectionHash());
    }
  },
};
