import type { ConnectionState, SecretState } from "./connection-state.js";
import { committedText } from "./history.js";

/** The toast once a connection is added, before its tools are listed. */
export const addedText = (name: string) =>
  "Added " + name + ". Checking it and listing its tools. Applied at once; nothing to publish.";

/** The toast once the tools of a connection just added are listed: how many, or that it did not answer. */
export function listedText(name: string, state: ConnectionState, tools: number) {
  if (state.state === "broken")
    return name + " was added but did not answer" + (state.problem ? ": " + state.reason : "") + ".";
  return (
    name +
    " works: " +
    String(tools) +
    (tools === 1 ? " tool" : " tools") +
    " listed. Grant one to a task in a draft to use it."
  );
}

/** Under the Secret field of a connection whose secret other connections name too, by their names. */
export const sharedText = (names: readonly string[]) =>
  "Shared with " + names.join(", ") + ": a new value applies to each.";

/** The toast once a connection is edited. */
export const savedText = (name: string) => "Saved " + name + ". Applied at once.";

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
