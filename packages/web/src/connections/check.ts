import type { ConnectionState } from "./state.js";
import { checkedText } from "./words.js";

/** What a read of Check again came to; none for the settings when a read of them was in flight already. */
type Read = { readonly error: string } | object | undefined;

const failed = (read: Read) => read !== undefined && "error" in read;

/** What Check again reads, each read waited for, the tasks' included, so that what it says stands on every answer. */
export async function readAll<S, C, X, T>(load: {
  settings: () => S;
  contracts: () => C;
  secrets: () => X;
  tasks: () => T;
}) {
  const [settings, contracts, secrets, tasks] = await Promise.all([
    load.settings(),
    load.contracts(),
    load.secrets(),
    load.tasks(),
  ]);
  return { settings, contracts, secrets, tasks };
}

/** The connection checked: when, its name, what state it was found in, and the secret it names, if any. */
export interface Checked {
  readonly time: string;
  readonly name: string;
  readonly state: ConnectionState;
  readonly secret: string | undefined;
}

/**
 * The toast of Check again: what came of it when every read it made answered, else what could not be read, and never
 * then that the connection works.
 */
export function checkText(
  { time, name, state, secret }: Checked,
  reads: { readonly contracts: Read; readonly settings: Read; readonly secrets: Read; readonly tasks: Read },
) {
  const unread = (["contracts", "settings", "secrets", "tasks"] as const).filter(what => failed(reads[what]));
  if (unread.length === 0) {
    return checkedText(time, name, state, secret);
  }
  const listed = unread
    .map(what => "the " + what)
    .join(", ")
    .replace(/, (?=[^,]*$)/, " and ");
  return "Could not check " + name + ": " + listed + " could not be read.";
}
