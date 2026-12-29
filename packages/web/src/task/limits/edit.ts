import type { LimitKey } from "../../manifest/limits.js";

import type { LimitField } from "./fields.js";

/** What was typed into a field, and the number the file has with it, none when it has none: another drops the text. */
export interface Typed {
  readonly text: string;
  readonly amount: number | undefined;
  readonly error?: string;
}

/** Write a number, or none, into the file; why it could not be, or none once it is. */
export type Write = (key: LimitKey, amount: number | undefined) => string | undefined;

/** Take `text` typed into `field`, over a file that has `amount`: write it once it reads and is another number. */
export function typeInto(field: LimitField, text: string, amount: number | undefined, write: Write): Typed {
  const wanted = field.read(text);
  if (wanted === undefined && text.trim() !== "") {
    return { text, amount, error: field.wrong };
  }
  const refusal = wanted === amount ? undefined : write(field.key, wanted);
  return refusal === undefined ? { text, amount: wanted } : { text, amount, error: refusal };
}

/** What a field shows for the file's `amount`: what was typed while the file has that number still, else the file's. */
export const shownIn = (field: LimitField, typed: Typed | undefined, amount: number | undefined): Typed =>
  typed !== undefined && typed.amount === amount
    ? typed
    : { text: amount === undefined ? "" : field.textOf(amount), amount };

/** The last change a panel wrote: to which limit, and the file's text before the first change to it and after the last. */
export interface Change {
  readonly key: LimitKey;
  readonly before: string;
  readonly after: string;
}

/**
 * The text to change for a keystroke in the field of `key`: while the file has what the field's last keystroke left, the
 * one before its first, so that a number cleared and typed again keeps its line and the comment there.
 */
export const textBefore = (last: Change | undefined, key: LimitKey, text: string) =>
  last?.key === key && last.after === text ? last.before : text;
