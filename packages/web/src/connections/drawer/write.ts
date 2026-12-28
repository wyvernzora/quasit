import { ApiError } from "../../api/client.js";
import { type ConnectionEntry, connectionNamed } from "../entries.js";
import type { SettingsAnswer } from "../../settings/document.js";
import { refusedText } from "../../workflows/actions.js";
import { sameJson } from "../../workflow/config/conflict.js";
import type { ReadOutcome, WriteOutcome } from "../../settings/workflows-state.js";

import { answeredText, secretRefusal } from "./secret-why.js";
import type { FormErrors, FormField } from "./form.js";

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

const fields: Readonly<Record<string, FormField>> = { url: "url", baseUrl: "url", "auth/header": "header" };

/** The field a refusal's message names by its JSON path under the connection `name`: the URL, the header, the secret. */
export function refusedField(message: string, name: string): FormField | undefined {
  const path = /\/settings\/connections\/([^\s/]+)((?:\/[^\s/]+)*)/.exec(message);
  if (path?.[1] !== name) return undefined;
  const rest = (path[2] ?? "").replace(/^\//, "").replace(/\.$/, "");
  if (rest === "auth/secret") return "secret";
  return Object.hasOwn(fields, rest) ? fields[rest] : undefined;
}

/** Why an entry was not written: under a field, or by the buttons. */
export type EntryRefusal = { readonly errors: FormErrors } | { readonly refused: string };

/**
 * What a refused write says: a refusal of the secrets it carried under Secret in the page's own words, a `400 invalid`,
 * the server's own refusal that names a path and a rule and quotes no value, under the field its path names, else by
 * the buttons; any other answer by its status and code alone.
 */
export function refusal(error: ApiError, name: string): EntryRefusal {
  const why = secretRefusal(error);
  if (why !== undefined) return { errors: { secret: why } };
  if (error.status !== 400 || error.code !== "invalid") return { refused: answeredText(error) };
  const field = refusedField(error.message, name);
  return field === undefined
    ? { refused: refusedText(error.message) }
    : { errors: { [field]: refusedText(error.message) } };
}

/** How a write of an entry ended: stored (none), refused, or not known, with what the drawer says by its buttons. */
export type EntryEnd = EntryRefusal | { readonly unknown: string } | undefined;

/** Whether the document `answer` holds the entry of the connection `name` as `entry`. */
const holds = (answer: SettingsAnswer, name: string, entry: ConnectionEntry) =>
  sameJson(connectionNamed(answer.settings, name), entry);

const unread = (reread: ReadOutcome | undefined) =>
  "The settings could not be read again: " + (reread && "error" in reread ? reread.error : "");

/** What a save whose end is not known says. */
export const notKnownText = (name: string) =>
  `The server did not confirm the save, so whether ${name} was saved is not known.`;
const lookAgain = " Close this form and look at the connection; set its secret again if it does not work.";

/**
 * Write the entry of the connection `name`, with the secrets typed, over the document read, after `check` passes it and
 * once more after a `409`; without a secret, an entry the document holds is not written. A write the server did not
 * answer ends the save: saved when no secret was typed and the settings read after hold the entry as written, else not
 * known, since only an answer says a secret was set and the page cannot tell who wrote what it reads. A `5xx` answer,
 * which the database may still apply, ends it not known.
 */
export async function writeEntry(
  write: WriteSettings,
  answer: SettingsAnswer,
  name: string,
  entry: ConnectionEntry,
  secrets: Secrets | undefined,
  check: (over: SettingsAnswer) => EntryRefusal | undefined,
): Promise<EntryEnd> {
  for (let over = answer; ;) {
    const blocked = check(over);
    if (blocked || (secrets === undefined && holds(over, name, entry))) return blocked;
    const outcome = await write(entryBody(over, name, entry, secrets));
    if (!("error" in outcome)) return undefined;
    const { error, reread } = outcome;
    if (!(error instanceof ApiError) || error.status >= 500) {
      const read = reread !== undefined && "answer" in reread;
      if (read && secrets === undefined && holds(reread.answer, name, entry)) return undefined;
      return { unknown: notKnownText(name) + lookAgain + (reread === undefined || read ? "" : " " + unread(reread)) };
    }
    if (error.status !== 409) return refusal(error, name);
    if (over !== answer) return { refused: "The settings changed again while this was saved. Save again." };
    if (reread === undefined || "error" in reread) return { refused: unread(reread) };
    over = reread.answer;
  }
}
