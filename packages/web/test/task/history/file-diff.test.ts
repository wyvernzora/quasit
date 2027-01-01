import { expect, test } from "vitest";

import { fileDiff, largest } from "../../../src/task/history/file-diff.js";
import { mostEdits } from "../../../src/task/history/hunks.js";

const text = (...lines: string[]) => lines.map(line => line + "\n").join("");
const change = (before: string | undefined, after: string | undefined) => ({
  label: "t/task.ts",
  name: "task.ts",
  ...(before !== undefined && { before }),
  ...(after !== undefined && { after }),
});
const hunksOf = (before: string | undefined, after: string | undefined) => {
  const diff = fileDiff(change(before, after));
  return "hunks" in diff ? diff.hunks : [];
};

test("a changed file counts the lines added and removed, each hunk numbered in its own file", () => {
  const diff = fileDiff(change(text("a", "b", "c", "d", "e", "f", "g", "h"), text("a", "B", "c", "d", "e", "f", "g")));
  expect(diff.stat).toBe("+1 −2");
  expect("hunks" in diff && diff.hunks.map(hunk => hunk.range)).toEqual(["Line 2", "Removed at the end of the file"]);
  expect("hunks" in diff && diff.hunks[0]?.lines).toEqual([
    { kind: "same", number: 1, text: "a" },
    { kind: "del", number: 2, text: "b" },
    { kind: "add", number: 2, text: "B" },
    { kind: "same", number: 3, text: "c" },
    { kind: "same", number: 4, text: "d" },
  ]);
});

test("a file that is not text, or is larger than 100,000 characters, is not diffed", () => {
  expect(largest).toBe(100_000);
  expect(fileDiff(change("a\u0000b", "a"))).toEqual({ stat: "Changed", hidden: "binary" });
  const big = "x".repeat(100_001);
  expect(fileDiff(change(undefined, big))).toEqual({ stat: "New file", hidden: "large" });
  expect(fileDiff(change(big, undefined))).toEqual({ stat: "Removed file", hidden: "large" });
  expect("hunks" in fileDiff(change(undefined, "x".repeat(100_000)))).toBe(true);
});

test("a change of more lines than the edit limit is not drawn, one of as many is", () => {
  const lines = (count: number, line: string) => text(...Array.from({ length: count }, () => line));
  const half = mostEdits / 2;
  expect(fileDiff(change(lines(half, "a"), lines(half, "b"))).stat).toBe("+" + String(half) + " −" + String(half));
  expect(fileDiff(change(lines(half + 1, "a"), lines(half, "b")))).toEqual({ stat: "Changed", hidden: "changes" });
  expect(fileDiff(change(undefined, lines(mostEdits * 2, "a"))).stat).toBe(
    "New file, " + String(mostEdits * 2) + " lines",
  );
  expect(fileDiff(change(lines(mostEdits * 2, "a"), "")).stat).toBe("+0 −" + String(mostEdits * 2));
});

test("a line that loses or gains the file's final newline is marked so, under the line", () => {
  const [hunk] = hunksOf("a\nb", "a\nb\n");
  expect(hunk?.lines).toEqual([
    { kind: "same", number: 1, text: "a" },
    { kind: "del", number: 2, text: "b", noNewline: true },
    { kind: "add", number: 2, text: "b" },
  ]);
  expect(fileDiff(change("a\nb", "a\nb\n")).stat).toBe("+1 −1");
});
