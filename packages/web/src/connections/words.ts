import type { ConnectionState } from "./state.js";

/** The toast once a connection is added, before its tools are listed. */
export const addedText = (name: string) =>
  "Added " + name + ". Checking it and listing its tools. Applied at once; nothing to publish.";

/** Why a connection was not seen to work, as a sentence goes on. */
function troubleText(name: string, state: ConnectionState, secret?: string) {
  const line = brokenLines(name, state, secret)[0].replace(/\.$/, "");
  return line === "" ? "its tools could not be read." : line.charAt(0).toLowerCase() + line.slice(1) + ".";
}

/** The toast once a connection just added was checked: how many tools it lists, or why none. */
export function listedText(name: string, state: ConnectionState, tools: number) {
  if (state.state !== "working") {
    return "Added " + name + ", but " + ("code" in state ? "" : "could not check it: ") + troubleText(name, state);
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

/** The toast of a save refused after its drawer was closed, by leaving its place, before it settled. */
export const notSavedText = (name: string) => "Connection " + name + " was not saved.";

/** The toast of a save whose drawer was closed before anybody knew its end. */
export const notKnownText = (name: string) => "It is not known whether connection " + name + " was saved.";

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

/** The toast of a deletion refused after its page was left. */
export const notDeletedText = (name: string, why: string) => "Connection " + name + " was not deleted. " + why;

/** The first two lines of the panel of a connection that is broken or not ready, by why. */
export function brokenLines(name: string, state: ConnectionState, secret = ""): readonly [string, string] {
  if (!("code" in state)) {
    return ["", ""];
  }
  const lines: Readonly<Record<string, readonly [string, string]>> = {
    unanswered: [
      "The service does not list its tools now",
      "It did before. Now " + name + " did not answer, or refused the server. Check its URL and secret.",
    ],
    unlisted: [
      "The tools are not listed",
      "The service did not answer or refused the server, or its list is too large to be told. Check its URL and secret.",
    ],
    unread: [
      "The server has not got it ready",
      "The server could not read its own settings, and tries again soon. This says nothing of the service.",
    ],
    unknown_account: ["The account is not known", "The settings do not say whose account its secret is of."],
    secret_missing: [
      "The secret is not set",
      "The server can’t reach this service: its secret " + secret + " is not set.",
    ],
    secret_unreadable: [
      "The secret cannot be read",
      "The server holds a value for " + secret + " that it cannot decrypt. Set it again.",
    ],
  };
  return lines[state.code] ?? [state.reason, ""];
}

/** The toast of Check again: that the connection works, why it does not, or that it could not be checked. */
export function checkedText(time: string, name: string, state: ConnectionState, secret: string | undefined) {
  const checked = "Checked again at " + time + ": ";
  if (state.state === "working") {
    return checked + name + " works.";
  }
  return ("code" in state ? checked : "Could not check " + name + ": ") + troubleText(name, state, secret);
}
