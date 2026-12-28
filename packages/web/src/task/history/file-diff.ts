import { structuredPatch } from "diff";

import type { FileChange } from "./file-changes.js";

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

// ponytail: a change needing more than 1,000 line edits between two texts is not drawn; the worst under the size ceiling then costs about 40 ms in Node.
export const mostEdits = 1_000;

const lines = (count: number) => String(count) + (count === 1 ? " line" : " lines");

/** How many lines a text has, a last line without a newline counted. */
const lineCount = (text: string) => (text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0));

/**
 * Where a hunk is, as the design words it: the lines it adds, by their numbers, or the one line, or for a hunk that
 * only removes lines, the line of the file after it that follows them, `at`, or the end of that file of `total` lines.
 */
export function rangeText(added: readonly number[], at: number, total: number) {
  const [first] = added;
  const last = added.at(-1);
  if (first === undefined || last === undefined)
    return at > total ? "Removed at the end of the file" : "Removed before line " + String(at);
  return first === last ? "Line " + String(first) : "Lines " + String(first) + "–" + String(last);
}

/** A line of jsdiff's hunk as drawn, a carriage return that ends it kept apart from its text. */
function diffLine(kind: DiffLine["kind"], number: number, line: string): DiffLine {
  const text = line.slice(1);
  return text.endsWith("\r") ? { kind, number, text: text.slice(0, -1), cr: true } : { kind, number, text };
}

/**
 * The hunks between two texts, with two lines around each change, numbered in the file each line is in, or
 * `undefined` when two texts that are not empty need more than `mostEdits` line edits. Diffing against an empty text
 * costs no more than reading the other, so it has no limit.
 */
function hunks(before: string, after: string): Hunk[] | undefined {
  const maxEditLength = before !== "" && after !== "" ? mostEdits : Number.POSITIVE_INFINITY;
  const patch = structuredPatch("", "", before, after, undefined, undefined, { context: 2, maxEditLength });
  const total = lineCount(after);
  return patch?.hunks.map(hunk => {
    let old = hunk.oldStart;
    let now = hunk.newStart;
    const out: DiffLine[] = [];
    let at: number | undefined;
    for (const line of hunk.lines) {
      const previous = out.at(-1);
      if (line.startsWith("\\") && previous) out[out.length - 1] = { ...previous, noNewline: true };
      if (at === undefined && (line.startsWith("+") || line.startsWith("-"))) at = now;
      if (line.startsWith("+")) out.push(diffLine("add", now++, line));
      else if (line.startsWith("-")) out.push(diffLine("del", old++, line));
      else if (line.startsWith(" ")) out.push(diffLine("same", (old++, now++), line));
    }
    const added = out.filter(line => line.kind === "add").map(line => line.number);
    return { range: rangeText(added, at ?? now, total), lines: out };
  });
}

/**
 * A changed file's stat ("+6 −0", "New file, 30 lines", "Removed file, 4 lines") and hunks, unless it is not text,
 * too large, or changed too much to draw.
 */
export function fileDiff({ before, after }: FileChange): FileDiff {
  const texts = [before, after].filter(text => text !== undefined);
  const hidden = texts.some(text => text.includes("\u0000"))
    ? "binary"
    : texts.some(text => text.length > largest)
      ? "large"
      : undefined;
  const word = before === undefined ? "New file" : after === undefined ? "Removed file" : "Changed";
  if (hidden) return { stat: word, hidden };
  const shown = hunks(before ?? "", after ?? "");
  if (shown === undefined) return { stat: word, hidden: "changes" };
  const count = (kind: DiffLine["kind"]) => shown.flatMap(hunk => hunk.lines).filter(line => line.kind === kind).length;
  if (after === undefined)
    return { stat: "Removed file, " + lines(count("del")), hunks: shown.map(({ lines }) => ({ lines })) };
  const stat =
    before === undefined
      ? "New file, " + lines(count("add"))
      : "+" + String(count("add")) + " −" + String(count("del"));
  return { stat, hunks: shown };
}
