import type { SecretUser } from "./drawer/shared/secret.js";
import type { ConnectionState } from "./state.js";

/** The toast once a connection is added, before its tools are listed. */
export const addedText = (name: string) =>
  "Added " + name + ". Checking it and listing its tools. Applied at once; nothing to publish.";

/** Why a connection was not seen to work, as a sentence goes on, and what to do where only its tools are missing. */
function troubleText(name: string, state: ConnectionState, secret?: string) {
  const [line] = brokenLines(name, state, secret);
  if (line === "") {
    return "its tools could not be read.";
  }
  const advice = "code" in state ? unlistedLines(name, secret)[state.code]?.[1] : undefined;
  return line.charAt(0).toLowerCase() + line.slice(1) + "." + (advice === undefined ? "" : " " + advice);
}

/** The toast once a connection just added was checked: how many tools it lists, or why none. */
export function listedText(name: string, state: ConnectionState, tools: number, secret?: string) {
  if (state.state !== "working") {
    const trouble = troubleText(name, state, secret);
    return "Added " + name + ", but " + ("code" in state ? "" : "could not check it: ") + trouble;
  }
  return (
    name +
    " works: " +
    String(tools) +
    (tools === 1 ? " tool" : " tools") +
    " listed. Grant one to a task in a draft to use it."
  );
}

/** Under the Secret field of a connection whose secret others send too, with where each of them sends it. */
export const sharedText = (sharers: readonly SecretUser[]) =>
  "Shared with " +
  sharers
    .map(({ title, address }) => title + (address === null ? "" : " (" + (URL.parse(address)?.host ?? address) + ")"))
    .join(", ") +
  ": a new value is sent there too.";

/** The toast once a connection is edited. */
export const savedText = (name: string) => "Saved " + name + ". Applied at once.";

/** The toast once a connection is deleted. */
export const deletedText = (name: string) => "Deleted connection " + name + ". Applied at once.";

/**
 * Why a connection cannot be deleted: the published tasks that call its tools, by name in alphabetical order joined by
 * commas.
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

type Lines = Readonly<Record<string, readonly [string, string]>>;

/** What is wrong where a connection is there but its tools are not listed, and what to do. */
const unlistedLines = (name: string, secret = ""): Lines => ({
  unreachable: ["No connection to the service could be made", "Check its URL, and that the service is running."],
  refused: [
    "The service refused the server",
    secret === ""
      ? "Edit " + name + " and give it a secret."
      : "Set the secret " + secret + " again, and check that its account may use this service.",
  ],
  timeout: ["The service did not answer in time", "Check that it is running and not overloaded, then check again."],
  no_answer: [
    "What answers at its URL is not an MCP server",
    "Check the URL, also its path. If the service is an HTTP API, set its kind to HTTP.",
  ],
  unanswered: [
    "The service does not list its tools now",
    "It did before, and the server cannot tell what is wrong. Check its URL, certificate and secret, and the log of the service.",
  ],
  unlisted: [
    "The tools are not listed",
    "The service failed in another way, its certificate is not trusted, or its list is too large. Check its URL and secret, and the log of the service.",
  ],
});

/** The first two lines of the panel of a connection that is broken or not ready, by why. */
export function brokenLines(name: string, state: ConnectionState, secret = ""): readonly [string, string] {
  if (!("code" in state)) {
    return ["", ""];
  }
  const lines: Lines = {
    ...unlistedLines(name, secret),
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
