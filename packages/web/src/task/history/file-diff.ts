import type { FileChange } from "./file-changes.js";
import { hunks } from "./hunks.js";

/** A line of a hunk: added, removed or unchanged, with its number in the file it is in. */
export interface DiffLine {
  readonly kind: "add" | "del" | "same";
  readonly number: number;
  /** Its text, without a carriage return that ends it. */
  readonly text: string;
  /** A carriage return ends it, which an added or removed line shows. */
  readonly cr?: true;
  /** It is the last line of its file, and no newline follows it. */
  readonly noNewline?: true;
}

export interface Hunk {
  /** Where it is; a removed file's one hunk has none, its stat saying it all. */
  readonly range?: string;
  readonly lines: readonly DiffLine[];
}

/** What a file's panel shows: its stat line, and its hunks or why they are not shown. */
export type FileDiff =
  | { readonly stat: string; readonly hunks: readonly Hunk[] }
  | { readonly stat: string; readonly hidden: "binary" | "large" | "changes" };

// ponytail: a side over 100,000 characters is not diffed or drawn; raise the ceiling if real task files outgrow it.
export const largest = 100_000;

const lines = (count: number) => String(count) + (count === 1 ? " line" : " lines");

/**
 * A changed file's stat ("+6 −0", "New file, 30 lines", "Removed file, 4 lines") and hunks, unless it is not text,
 * too large, or changed too much to draw.
 */
export function fileDiff({ before, after }: FileChange): FileDiff {
  const texts = [before, after].filter(text => text !== undefined);
  const hidden = hiddenReason(texts);
  const word = before === undefined ? "New file" : after === undefined ? "Removed file" : "Changed";
  if (hidden) {
    return { stat: word, hidden };
  }
  const shown = hunks(before ?? "", after ?? "");
  if (shown === undefined) {
    return { stat: word, hidden: "changes" };
  }
  const count = (kind: DiffLine["kind"]) => shown.flatMap(hunk => hunk.lines).filter(line => line.kind === kind).length;
  if (after === undefined) {
    return { stat: "Removed file, " + lines(count("del")), hunks: shown.map(({ lines }) => ({ lines })) };
  }
  const stat =
    before === undefined
      ? "New file, " + lines(count("add"))
      : "+" + String(count("add")) + " −" + String(count("del"));
  return { stat, hunks: shown };
}

/** Why a change's texts are not drawn: one is not text, or one is too large. */
const hiddenReason = (texts: readonly string[]) =>
  texts.some(text => text.includes("\u0000"))
    ? "binary"
    : texts.some(text => text.length > largest)
      ? "large"
      : undefined;
