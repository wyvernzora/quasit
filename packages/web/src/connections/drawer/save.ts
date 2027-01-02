import type { LiveConnection } from "../entries.js";

import { changesOf, type ConnectionForm, formErrors, madeOf } from "./form.js";
import { type EntryEnd, fieldFinder, saveEntry } from "./shared/save.js";

const fieldOf = fieldFinder(
  { connection_name_taken: "name", secret_name: "name" },
  { name: "name", "auth/header": "header" },
);

/**
 * Save the form over the connection as it was opened, or as a new one. The command is of `action`, another one for each
 * form that is opened.
 */
export const saveConnection = (
  form: ConnectionForm,
  opened?: LiveConnection,
  action = "connection",
): Promise<EntryEnd<LiveConnection>> =>
  saveEntry({
    ...{ action, opened, made: madeOf(form, opened), changes: changesOf(form, opened), fieldOf },
    storedIn: ({ connections }) => connections.find(({ connectionId }) => connectionId === opened?.connectionId),
    errorsIn: now => formErrors(form, now, opened),
  });
