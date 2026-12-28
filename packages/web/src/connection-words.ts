import type { SecretState } from "./connection-state.js";
import { committedText } from "./history.js";

/** Where a secret's state is told: a cell of the list, a connection's details, or under the drawer's Secret field. */
export type SecretPlace = "list" | "details" | "drawer";

const unsetWords: Readonly<Record<SecretPlace, readonly [string, string]>> = {
  list: ["Not set on the server", "Cannot be read"],
  details: ["Not set on the server", "Cannot be read"],
  drawer: ["Not set on the server.", "Cannot be read on the server. Set it again."],
};

/** A secret's state in words: set, and when but in the list, in the words of a commit's date, or in amber why not. */
export function secretText(secret: SecretState, now: number, place: SecretPlace) {
  if (secret.state === "set") {
    if (place === "list") return { text: "Set" };
    const when = committedText(secret.updatedAt, now).replace(/^Today/, "today");
    return { text: "Set " + when + (place === "drawer" ? "." : "") };
  }
  const [missing, unreadable] = unsetWords[place];
  return { text: secret.state === "missing" ? missing : unreadable, warn: true };
}
