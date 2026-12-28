import { committedText } from "../task/history/commit-time.js";

import type { ConnectionState, SecretState } from "./state.js";

/** The toast once a connection is added, before its tools are listed. */
export const addedText = (name: string) =>
  "Added " + name + ". Checking it and listing its tools. Applied at once; nothing to publish.";

/** The toast once the tools of a connection just added are listed: how many, or that it did not answer. */
export function listedText(name: string, state: ConnectionState, tools: number) {
  if (state.state === "broken") {
    return name + " was added but did not answer" + (state.problem ? ": " + state.reason : "") + ".";
  }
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

/** The toast once a connection is deleted. */
export const deletedText = (name: string) => "Deleted connection " + name + ". Applied at once.";

/**
 * Why a connection cannot be deleted: the published tasks that call its tools, by their short names in alphabetical
 * order joined by commas.
 */
export function boundText(name: string, tasks: readonly string[]) {
  const sorted = [...tasks].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const many = sorted.length > 1;
  return (
    name +
    " can’t be deleted: published task" +
    (many ? "s " : " ") +
    sorted.join(", ") +
    (many ? " call" : " calls") +
    " its tools. Remove the grants in a draft and publish it first."
  );
}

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
    if (place === "list") {
      return { text: "Set" };
    }
    const when = committedText(secret.updatedAt, now).replace(/^Today/, "today");
    return { text: "Set " + when + (place === "drawer" ? "." : "") };
  }
  const [missing, unreadable] = unsetWords[place];
  return { text: secret.state === "missing" ? missing : unreadable, warn: true };
}

/** The first two lines of the panel of a broken connection, by why it is broken. */
export function brokenLines(
  name: string,
  state: ConnectionState,
  secret: string | undefined,
): readonly [string, string] {
  if (state.state !== "broken") {
    return ["", ""];
  }
  const { problem } = state;
  if (problem === undefined) {
    return ["The service does not answer", "The server asked " + name + " for its tools and got no answer."];
  }
  if (problem.code === "secret_missing") {
    return [
      "The secret is not set",
      "The server can’t reach this service: its secret " + (secret ?? "") + " is not set.",
    ];
  }
  if (problem.code === "secret_unreadable") {
    return [
      "The secret cannot be read",
      "The server holds a value for " + (secret ?? "") + " that it cannot decrypt. Set it again.",
    ];
  }
  return [problem.message, ""];
}

/** The toast of Check again: that the connection works, or the panel's first line, lower-cased. */
export function checkedText(time: string, name: string, state: ConnectionState, secret: string | undefined) {
  const [first] = brokenLines(name, state, secret);
  const line = first.replace(/\.$/, "");
  return (
    "Checked again at " +
    time +
    ": " +
    (line === "" ? name + " works." : line.charAt(0).toLowerCase() + line.slice(1) + ".")
  );
}
