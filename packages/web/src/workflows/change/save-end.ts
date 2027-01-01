import type { EntryChanged } from "./entry.js";
import { type Fault, faultsOf, placed } from "./faults.js";

/** What came of an attempt to save a form of one entry of the live settings. */
export interface SaveEnd<Entry> {
  readonly errors: Readonly<Record<string, string>>;
  readonly refused?: string;
  readonly isSaved?: true;
  /** Nobody knows whether it was saved, and its user asks no more. */
  readonly isGivenUp?: true;
  /** The entry changed on the server since the form was opened: what it is there, or nothing once it is gone. */
  readonly conflict?: { readonly stored: Entry | undefined };
}

/** The toast of a save that was not made, or of which nobody knows, by the time its form was left. */
export const unsavedText = ({ isGivenUp }: SaveEnd<unknown>, what: string) =>
  isGivenUp ? "It is not known whether " + what + " was saved." : "Not saved: " + what + ".";

interface Told<Entry> {
  /** What the page itself refused, before anything was sent. */
  readonly errors: Readonly<Record<string, string>>;
  readonly stored: () => Entry | undefined;
  readonly fieldOf: (fault: Fault) => string | undefined;
  readonly nameOf?: (id: string) => string | undefined;
}

/** What came of the change that a form sent, each fault at its field. */
export function endOf<Entry>(settled: EntryChanged | undefined, told: Told<Entry>): SaveEnd<Entry> {
  const { errors, stored, fieldOf, nameOf } = told;
  if (settled?.state === "conflict") {
    return Object.keys(errors).length > 0 ? { errors } : { errors, conflict: { stored: stored() } };
  }
  if (settled?.state === "refused") {
    return placed(faultsOf(settled.error, nameOf), fieldOf);
  }
  return { errors: {}, ...(settled ? { isSaved: true } : { isGivenUp: true }) };
}
