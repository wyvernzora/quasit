import { type StructuredPatchHunk, structuredPatch } from "diff";

import type { DiffLine, Hunk } from "./file-diff.js";

// ponytail: a change needing more than 1,000 line edits between two texts is not drawn; the worst under the size ceiling then costs about 40 ms in Node.
export const mostEdits = 1_000;

/** How many lines a text has, a last line without a newline counted. */
const lineCount = (text: string) => (text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0));

/**
 * Where a hunk is, as the design words it: the lines it adds, by their numbers, or the one line, or for a hunk that
 * only removes lines, the line of the file after it that follows them, `at`, or the end of that file of `total` lines.
 */
export function rangeText(added: readonly number[], at: number, total: number) {
  const [first] = added;
  const last = added.at(-1);
  if (first === undefined || last === undefined) {
    return at > total ? "Removed at the end of the file" : "Removed before line " + String(at);
  }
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
export function hunks(before: string, after: string): Hunk[] | undefined {
  const maxEditLength = before !== "" && after !== "" ? mostEdits : Number.POSITIVE_INFINITY;
  const patch = structuredPatch("", "", before, after, undefined, undefined, { context: 2, maxEditLength });
  const total = lineCount(after);
  return patch?.hunks.map(hunk => hunkOf(hunk, total));
}

/** A hunk of jsdiff's patch as drawn, where it is worded against the `total` lines of the file after it. */
function hunkOf(hunk: StructuredPatchHunk, total: number): Hunk {
  let old = hunk.oldStart;
  let now = hunk.newStart;
  const out: DiffLine[] = [];
  let at: number | undefined;
  for (const line of hunk.lines) {
    const previous = out.at(-1);
    if (line.startsWith("\\") && previous) {
      out[out.length - 1] = { ...previous, noNewline: true };
    }
    if (at === undefined && isChange(line)) {
      at = now;
    }
    if (line.startsWith("+")) {
      out.push(diffLine("add", now++, line));
    } else if (line.startsWith("-")) {
      out.push(diffLine("del", old++, line));
    } else if (line.startsWith(" ")) {
      out.push(diffLine("same", (old++, now++), line));
    }
  }
  const added = out.filter(line => line.kind === "add").map(line => line.number);
  return { range: rangeText(added, at ?? now, total), lines: out };
}

const isChange = (line: string) => line.startsWith("+") || line.startsWith("-");
