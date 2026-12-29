import type { Connection } from "@quasit/api";

import { connectionNamed } from "../entries.js";
import { sameJson } from "../../workflow/config/conflict.js";
import type { SettingsAnswer } from "../../settings/document.js";
import type { ConnectionReads } from "../use-reads.js";
import type { SettingsStore } from "../../settings/use-document.js";

import type { EntryRefusal } from "./refusal.js";
import { type EntryEnd, type WriteSettings, writeEntry } from "./write.js";
import { type ConnectionForm, entryOf, formErrors, secretNameOf } from "./form.js";

/** What saving a connection reads and writes: the document read, and the server's settings writes. */
export interface SaveDeps {
  readonly answer: SettingsAnswer;
  readonly write: WriteSettings;
}

/** The connection a form edits, by its name and its entry as the form was opened on it. */
export interface Opened {
  readonly name: string;
  readonly entry: Connection;
}

/**
 * What came of a save: refused, with errors under fields or a refusal by the buttons; not known, after a write the
 * server did not answer; or the connection saved, new or not.
 */
export type SaveResult = NonNullable<EntryEnd> | { readonly saved: string; readonly added: boolean };

const reopen = " Close this form and open it again to edit the current version.";

/**
 * Why the entry cannot be written over the document `answer`: it must hold under the name exactly the entry the form
 * was opened on, `stored`, or nothing for a new connection, whoever wrote what it holds instead.
 */
function conflict(answer: SettingsAnswer, name: string, stored: Connection | undefined): EntryRefusal | undefined {
  const there = connectionNamed(answer.settings, name);
  if (sameJson(there, stored)) {
    return undefined;
  }
  if (stored === undefined) {
    return { errors: { name: "A connection named " + name + " already exists." } };
  }
  if (there === undefined) {
    return { refused: name + " was deleted on the server, so these changes were not saved." };
  }
  return {
    refused: name + " changed on the server since this form was opened, so these changes were not saved." + reopen,
  };
}

/**
 * Save the form as a new connection, or over the connection `opened`, in one settings write that carries the secret
 * typed, under the name the entry gives it or else the connection's own, so that the server sets both or neither.
 * Each document written over must still hold what the form was opened on, and the form must pass the browser's checks
 * on it.
 */
export async function saveConnection(deps: SaveDeps, form: ConnectionForm, opened?: Opened): Promise<SaveResult> {
  const { name } = form;
  const stored = opened?.entry;
  const secret = form.secret === "" ? undefined : secretNameOf(name, stored);
  const entry = entryOf(form, secret ?? stored?.auth?.secret);
  const check = (base: SettingsAnswer) => {
    const errors = formErrors(form, base.settings, opened?.name);
    return conflict(base, name, stored) ?? (Object.keys(errors).length ? { errors } : undefined);
  };
  const secrets = secret === undefined ? undefined : { [secret]: form.secret };
  const end = await writeEntry(deps.write, { answer: deps.answer, name, entry, secrets, check });
  return end ?? { saved: name, added: stored === undefined };
}

/** What starting a save reads and writes: the settings store, and the screen's reads to read again after it. */
export interface SaveSources {
  readonly settings: Pick<SettingsStore, "state" | "write">;
  readonly reads: Pick<ConnectionReads, "refresh" | "refreshRest">;
}

/**
 * Save the form over `opened`, the connection as the form was opened on it, never as the document holds it now. It is
 * refused at once while the settings are read or written, and waits for no other read, the secrets' included. A save
 * that stored an edit, or whose end is not known, reads the screen's reads again after it; a connection added lists it
 * then, and a refusal stored nothing and reads nothing, so the form stays on for the field in error to take the focus;
 * but one that came after a `409`, which read the settings again, reads the rest again to stand level with them.
 */
export async function startSave(
  { settings, reads }: SaveSources,
  form: ConnectionForm,
  opened?: Opened,
): Promise<SaveResult> {
  const { answer, busy } = settings.state;
  if (answer === undefined || busy !== undefined) {
    return { refused: "The settings are being read or written. Save again in a moment." };
  }
  const writes = { sent: 0, reread: false };
  const write: WriteSettings = async body => {
    writes.sent += 1;
    const outcome = await settings.write(body);
    writes.reread ||= "error" in outcome && outcome.reread !== undefined && "answer" in outcome.reread;
    return outcome;
  };
  const result = await saveConnection({ answer, write }, form, opened);
  const stored = "saved" in result;
  if ("unknown" in result || (stored && writes.sent > 0 && !result.added)) {
    void reads.refresh();
  } else if (!stored && writes.reread) {
    reads.refreshRest();
  }
  return result;
}
