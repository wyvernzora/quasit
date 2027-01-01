import { expect, test } from "vitest";

import { changedSpans, longestMarked, mostWordEdits } from "../../../src/task/history/diff-marks.js";
import type { DiffLine } from "../../../src/task/history/file-diff.js";

const line = (kind: DiffLine["kind"], text: string): DiffLine => ({ kind, number: 1, text });

test("the n-th removed line of a change is compared word by word with the n-th added one", () => {
  const spans = changedSpans([
    line("same", "a"),
    line("del", "return 1;"),
    line("del", "gone"),
    line("add", "return 2;"),
    line("same", "b"),
  ]);
  expect(spans).toEqual([[], [[7, 8]], [], [[7, 8]], []]);
});

test("a pair needing more word edits than the limit, or with a line past the longest marked, marks nothing", () => {
  const words = (count: number, word: string) => Array.from({ length: count }, () => word).join(" ");
  const half = mostWordEdits / 2;
  const marked = changedSpans([line("del", words(half, "a")), line("add", words(half, "b"))]);
  expect(marked.map(spans => spans.length)).toEqual([half, half]);
  expect(changedSpans([line("del", words(half + 1, "a")), line("add", words(half, "b"))])).toEqual([[], []]);
  const long = "x".repeat(longestMarked - 2) + " ";
  expect(changedSpans([line("del", long + "a"), line("add", long + "b")])).toEqual([
    [[longestMarked - 1, longestMarked]],
    [[longestMarked - 1, longestMarked]],
  ]);
  expect(changedSpans([line("del", "x" + long + "a"), line("add", "x" + long + "b")])).toEqual([[], []]);
});
