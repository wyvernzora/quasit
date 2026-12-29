/** The last change a panel wrote: to which part, and the file's text before the first change to it and after the last. */
export interface Change {
  readonly key: string;
  readonly before: string;
  readonly after: string;
}

/**
 * The text to change for a keystroke in the field of `key`: while the file has what the field's last keystroke left, the
 * one before its first, so that what one keystroke moves or takes out is there again for the next.
 */
export const textBefore = (last: Change | undefined, key: string, text: string) =>
  last?.key === key && last.after === text ? last.before : text;
