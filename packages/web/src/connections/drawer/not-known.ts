import type { Connection } from "@quasit/api";

import { connectionNamed } from "../entries.js";
import type { SettingsAnswer } from "../../settings/document.js";
import type { ReadOutcome } from "../../settings/workflows-state.js";
import { sameJson } from "../../workflow/config/conflict.js";

import type { EntryEnd, EntryWrite } from "./write.js";

export const unread = (reread: ReadOutcome | undefined) =>
  "The settings could not be read again: " + (reread && "error" in reread ? reread.error : "");

/** What a save whose end is not known says. */
export const notKnownText = (name: string) =>
  `The server did not confirm the save, so whether ${name} was saved is not known.`;
const lookAgain = " Close this form and look at the connection; set its secret again if it does not work.";

/** Whether the document `answer` holds the entry of the connection `name` as `entry`. */
export const holds = (answer: SettingsAnswer, name: string, entry: Connection) =>
  sameJson(connectionNamed(answer.settings, name), entry);

/**
 * How a write the server did not answer, or answered `5xx`, ends: saved when no secret was typed and the settings read
 * after hold the entry as written, else not known.
 */
export function unansweredEnd(
  reread: ReadOutcome | undefined,
  { name, entry, secrets }: Pick<EntryWrite, "name" | "entry" | "secrets">,
): EntryEnd {
  const read = reread !== undefined && "answer" in reread;
  if (read && secrets === undefined && holds(reread.answer, name, entry)) {
    return undefined;
  }
  return { unknown: notKnownText(name) + lookAgain + (reread === undefined || read ? "" : " " + unread(reread)) };
}
