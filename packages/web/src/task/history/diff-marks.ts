import { diffWordsWithSpace } from "diff";

import { paint, type Token } from "../../code/paint.js";

import type { DiffLine } from "./file-diff.js";

/** A painted piece of a diff line, marked when the change touched it. */
export interface Mark extends Token {
  readonly changed: boolean;
}

// ponytail: a line pair needing more than 100 word edits marks nothing; the worst pair then costs about 2 ms in Node.
export const mostWordEdits = 100;

// ponytail: a line pair with a line over 2,000 characters marks nothing, so that cutting it into tokens stays cheap.
export const longestMarked = 2_000;

/** The word changes between two lines, or `undefined` when either is too long or they differ too much to mark. */
const wordChanges = (old: string, now: string) =>
  old.length > longestMarked || now.length > longestMarked
    ? undefined
    : diffWordsWithSpace(old, now, { maxEditLength: mostWordEdits });

/**
 * The spans of each line the change touched: in each run of removed lines followed by added lines, the n-th removed
 * line is compared word by word with the n-th added one. A line with no partner is all changed, so marks nothing, and
 * so does a pair that is too long or differs too much.
 */
export function changedSpans(lines: readonly DiffLine[]): [number, number][][] {
  const spans = lines.map((): [number, number][] => []);
  for (let start = 0; start < lines.length;) {
    const middle = runEnd(lines, start, "del");
    const end = runEnd(lines, middle, "add");
    for (let pair = 0; pair < Math.min(middle - start, end - middle); pair++) {
      markPair(lines, spans, { old: start + pair, now: middle + pair });
    }
    start = Math.max(end, start + 1);
  }
  return spans;
}

/** The word changes between a removed line and its added partner, none when they are not to be marked. */
const pairChanges = (lines: readonly DiffLine[], old: number, now: number) =>
  wordChanges(lines[old]?.text ?? "", lines[now]?.text ?? "") ?? [];

/** Where the run of lines of one kind that starts at `start` ends. */
function runEnd(lines: readonly DiffLine[], start: number, kind: DiffLine["kind"]) {
  let end = start;
  while (lines[end]?.kind === kind) {
    end++;
  }
  return end;
}

/** Pushes the spans of a removed line and its added partner that the change touched. */
function markPair(lines: readonly DiffLine[], spans: [number, number][][], { old, now }: { old: number; now: number }) {
  let removedAt = 0;
  let addedAt = 0;
  for (const part of pairChanges(lines, old, now)) {
    const size = part.value.length;
    if (part.removed) {
      spans[old]?.push([removedAt, (removedAt += size)]);
    } else if (part.added) {
      spans[now]?.push([addedAt, (addedAt += size)]);
    } else {
      removedAt = removedAt + size;
      addedAt = addedAt + size;
    }
  }
}

/** A line painted as the code view paints its language, each token cut where a changed span starts or ends. */
export function marks(text: string, path: string, spans: readonly (readonly [number, number])[]): Mark[] {
  const cuts = new Set(spans.flat());
  const out: Mark[] = [];
  let at = 0;
  for (const token of paint(text, path)) {
    const end = at + token.text.length;
    const stops = [...cuts].filter(cut => cut > at && cut < end).sort((a, b) => a - b);
    for (const [from, to] of [at, ...stops].map((from, index) => [from, stops[index] ?? end] as const)) {
      const changed = spans.some(([start, stop]) => from >= start && to <= stop);
      out.push({ text: text.slice(from, to), kind: token.kind, changed });
    }
    at = end;
  }
  return out;
}
