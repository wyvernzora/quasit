import { addedText, savedText } from "../words.js";

import type { ConnectionForm, FormErrors } from "./form.js";
import type { SaveResult } from "./save.js";
import { notKnownText } from "./not-known.js";

/** What the drawer holds after an attempt: the form, the errors under its fields, a refusal by its buttons, a toast. */
export interface Settled {
  readonly form: ConnectionForm;
  readonly errors: FormErrors;
  readonly refused?: string;
  /** The toast once the connection is saved, which closes the drawer. */
  readonly toast?: string;
  /** Whether the save ended not known, which turns Save off until the drawer is closed. */
  readonly unknown?: true;
}

/**
 * The drawer once an attempt settles. The secret typed stays in the field after a refusal, so that saving again sends
 * it, and is cleared once the save is saved or not known. No error, refusal or toast holds it.
 */
export function settle(form: ConnectionForm, result: SaveResult): Settled {
  if ("errors" in result) {
    return { form, errors: result.errors };
  }
  if ("refused" in result) {
    return { form, errors: {}, refused: result.refused };
  }
  if ("unknown" in result) {
    return { form: { ...form, secret: "" }, errors: {}, refused: result.unknown, unknown: true };
  }
  const toast = result.added ? addedText(result.saved) : savedText(result.saved);
  return { form: { ...form, secret: "" }, errors: {}, toast };
}

/** What the drawer keeps of a settled attempt beside its form: never the form, so a typed secret is in the field alone. */
export const shownOf = ({ errors, refused, unknown }: Settled): Pick<Settled, "errors" | "refused" | "unknown"> => ({
  errors,
  ...(refused !== undefined && { refused }),
  ...(unknown && { unknown }),
});

/** Whether the form and Save are off: a request in flight, or the last save ended not known, until the drawer closes. */
export const saveOff = (last: Pick<Settled, "unknown"> | undefined, inFlight: boolean) =>
  inFlight || last?.unknown === true;

/** The toast of a save refused after its drawer was closed, by leaving its place, before it settled. */
export const notSavedText = (name: string) => "Connection " + name + " was not saved.";

/**
 * What a save's completion does to its drawer: while it is open, settle it, and close it once saved. A drawer gone
 * before the save settled, which leaving its place does, is not touched, so no later drawer is, and the toast says
 * what came of the save.
 */
export function completion(next: Settled, open: boolean, name: string) {
  if (open) {
    return { settles: true, closes: next.toast !== undefined, toast: next.toast };
  }
  const toast = next.toast ?? (next.unknown ? notKnownText(name) : notSavedText(name));
  return { settles: false, closes: false, toast };
}
