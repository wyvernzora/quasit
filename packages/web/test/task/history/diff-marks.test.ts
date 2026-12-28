import { expect, test } from "vitest";

import { changedSpans, longestMarked, marks, mostWordEdits } from "../../../src/task/history/diff-marks.js";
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

test("a line added with no removed partner marks nothing", () => {
  expect(changedSpans([line("add", "x"), line("same", "y")])).toEqual([[], []]);
});

test("a painted line is cut where a changed span starts and ends, keeping each token's kind", () => {
  expect(marks('x = "ab";', "task.ts", [[5, 7]])).toEqual([
    { text: "x = ", kind: "text", changed: false },
    { text: '"', kind: "string", changed: false },
    { text: "ab", kind: "string", changed: true },
    { text: '"', kind: "string", changed: false },
    { text: ";", kind: "text", changed: false },
  ]);
});

test("every removed line of a run is compared with its added partner, not only the first", () => {
  const spans = changedSpans([line("del", "a 1"), line("del", "b 1"), line("add", "a 2"), line("add", "b 2")]);
  expect(spans).toEqual([[[2, 3]], [[2, 3]], [[2, 3]], [[2, 3]]]);
});

test("a token is cut at every changed span, never into empty pieces", () => {
  expect(
    marks("abcdef", "notes", [
      [1, 2],
      [4, 5],
    ]),
  ).toEqual([
    { text: "a", kind: "text", changed: false },
    { text: "b", kind: "text", changed: true },
    { text: "cd", kind: "text", changed: false },
    { text: "e", kind: "text", changed: true },
    { text: "f", kind: "text", changed: false },
  ]);
  expect(marks("ab", "notes", [[0, 2]])).toEqual([{ text: "ab", kind: "text", changed: true }]);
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
