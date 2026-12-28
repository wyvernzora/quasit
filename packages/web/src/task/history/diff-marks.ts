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
    let middle = start;
    while (lines[middle]?.kind === "del") {
      middle++;
    }
    let end = middle;
    while (lines[end]?.kind === "add") {
      end++;
    }
    for (let pair = 0; pair < Math.min(middle - start, end - middle); pair++) {
      const old = start + pair;
      const now = middle + pair;
      let at = 0;
      let to = 0;
      for (const part of wordChanges(lines[old]?.text ?? "", lines[now]?.text ?? "") ?? []) {
        const size = part.value.length;
        if (part.removed) {
          spans[old]?.push([at, (at += size)]);
        } else if (part.added) {
          spans[now]?.push([to, (to += size)]);
        } else {
          at = at + size;
          to = to + size;
        }
      }
    }
    start = Math.max(end, start + 1);
  }
  return spans;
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
