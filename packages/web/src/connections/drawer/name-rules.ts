import { connectionsOf, otherUsers } from "../entries.js";
import type { Settings } from "../../settings/document.js";

/** The longest name a secret can have, so the longest a connection that keeps its secret under its own name can have. */
const secretLength = 64;

/** Whether a secret typed is kept under the connection's own name: for a new one, or one whose entry names none. */
export function keptUnderOwnName(settings: Settings | undefined, name: string, editing: string | undefined) {
  const stored = connectionsOf(settings).find(([each]) => each === (editing ?? name))?.[1];
  return editing === undefined || stored?.auth === undefined;
}

/** Why a connection's name is refused: empty, or breaking the server's rule. */
export function nameError(name: string) {
  if (name === "") {
    return "Enter a name.";
  }
  return /^[A-Za-z0-9_-]+$/.test(name) ? undefined : "Use letters, digits, hyphens and underscores.";
}

/** Why a secret cannot be kept under the connection's own name: too long, or another connection's secret already. */
export function ownSecretError(settings: Settings | undefined, name: string) {
  const [other] = otherUsers(settings, name, name);
  if (name.length > secretLength) {
    return "A connection with a secret needs a name of at most 64 characters.";
  }
  return other === undefined ? undefined : "Connection " + other + " already uses a secret named " + name + ".";
}
