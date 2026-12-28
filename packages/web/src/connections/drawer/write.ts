import { ApiError } from "../../api/client.js";
import type { ConnectionEntry } from "../entries.js";
import type { SettingsAnswer } from "../../settings/document.js";
import type { WriteOutcome } from "../../settings/workflows-state.js";

import { holds, unansweredEnd, unread } from "./not-known.js";
import { type EntryRefusal, refusal } from "./refusal.js";

/** The secrets a settings write sets beside its document, each value by its name. */
type Secrets = Readonly<Record<string, string>>;

/** Write a whole settings document over the version it was read at, with the secrets to set beside it. */
export type WriteSettings = (body: { version: number; settings: object; secrets?: Secrets }) => Promise<WriteOutcome>;

const connectionsIn = ({ settings }: SettingsAnswer) =>
  typeof settings.connections === "object" && settings.connections !== null ? settings.connections : {};

/**
 * The document read with the entry of the connection `name` set, in its place when it holds one and last otherwise,
 * and the secrets the same write sets. A computed key defines an own property, so a name such as `__proto__` is
 * written as a connection.
 */
export const entryBody = (answer: SettingsAnswer, name: string, entry: ConnectionEntry, secrets?: Secrets) => ({
  version: answer.version,
  settings: { ...answer.settings, connections: { ...connectionsIn(answer), [name]: entry } },
  ...(secrets && { secrets }),
});

/** The document read without the connection `name`, everything else sent back as read. */
export const removalBody = (answer: SettingsAnswer, name: string) => ({
  version: answer.version,
  settings: {
    ...answer.settings,
    connections: Object.fromEntries(Object.entries(connectionsIn(answer)).filter(([each]) => each !== name)),
  },
});

/** How a write of an entry ended: stored (none), refused, or not known, with what the drawer says by its buttons. */
export type EntryEnd = EntryRefusal | { readonly unknown: string } | undefined;

/** What a save writes: the entry of the connection `name` over the document read, with the secrets typed. */
export interface EntryWrite {
  readonly answer: SettingsAnswer;
  readonly name: string;
  readonly entry: ConnectionEntry;
  readonly secrets: Secrets | undefined;
  /** Why the entry may not be written over a document, if it may not. */
  readonly check: (base: SettingsAnswer) => EntryRefusal | undefined;
}

/**
 * Write the entry of the connection `name`, with the secrets typed, over the document read, after `check` passes it and
 * once more after a `409`; without a secret, an entry the document holds is not written. A write the server did not
 * answer ends the save: saved when no secret was typed and the settings read after hold the entry as written, else not
 * known, since only an answer says a secret was set and the page cannot tell who wrote what it reads. A `5xx` answer,
 * which the database may still apply, ends it not known.
 */
export async function writeEntry(write: WriteSettings, written: EntryWrite): Promise<EntryEnd> {
  const { answer, name, entry, secrets, check } = written;
  for (let base = answer; ;) {
    const blocked = check(base);
    if (blocked || (secrets === undefined && holds(base, name, entry))) {
      return blocked;
    }
    const outcome = await write(entryBody(base, name, entry, secrets));
    if (!("error" in outcome)) {
      return undefined;
    }
    const next = afterFailure(outcome, written, base);
    if ("end" in next) {
      return next.end;
    }
    base = next.retry;
  }
}

type Failure = Extract<WriteOutcome, { readonly error: unknown }>;

/** How a failed write ends the save, or the document a `409` read again, to write over once more. */
function afterFailure(
  { error, reread }: Failure,
  { answer, name, entry, secrets }: EntryWrite,
  base: SettingsAnswer,
): { readonly end: EntryEnd } | { readonly retry: SettingsAnswer } {
  if (!(error instanceof ApiError) || error.status >= 500) {
    return { end: unansweredEnd(reread, { name, entry, secrets }) };
  }
  if (error.status !== 409) {
    return { end: refusal(error, name) };
  }
  if (base !== answer) {
    return { end: { refused: "The settings changed again while this was saved. Save again." } };
  }
  if (reread === undefined || "error" in reread) {
    return { end: { refused: unread(reread) } };
  }
  return { retry: reread.answer };
}
