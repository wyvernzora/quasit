import { expect, test } from "vitest";

import { fileDiff, largest } from "../../../src/task/history/file-diff.js";
import { mostEdits, rangeText } from "../../../src/task/history/hunks.js";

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

test("a hunk's range names the lines it adds, the one line, or where it removed lines", () => {
  expect(rangeText([23, 24, 25, 26, 27, 28], 23, 40)).toBe("Lines 23–28");
  expect(rangeText([5], 5, 40)).toBe("Line 5");
  expect(rangeText([], 7, 40)).toBe("Removed before line 7");
  expect(rangeText([], 8, 7)).toBe("Removed at the end of the file");
});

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

test("where lines were removed is the line of the file after the commit that follows them", () => {
  const ranges = hunksOf(
    text("a", "b", "c", "d", "e", "f", "g", "h"),
    text("x", "y", "a", "b", "c", "d", "e", "f", "g"),
  );
  expect(ranges.map(hunk => hunk.range)).toEqual(["Lines 1–2", "Removed at the end of the file"]);
  const twice = hunksOf(
    text("a", "b", "c", "d", "e", "f", "g", "h", "i", "j"),
    text("a", "c", "d", "f", "g", "h", "i", "j"),
  );
  expect(twice.map(hunk => hunk.range)).toEqual(["Removed before line 2"]);
});

test("a drawn line keeps the white space at its ends", () => {
  expect(hunksOf(text("  a "), text(" b  "))[0]?.lines.map(line => line.text)).toEqual(["  a ", " b  "]);
});

test("a new file and a removed file say so with their lines, and a removed file's hunk has no range", () => {
  expect(fileDiff(change(undefined, text("x", "y"))).stat).toBe("New file, 2 lines");
  expect(fileDiff(change(undefined, text("x"))).stat).toBe("New file, 1 line");
  expect(fileDiff(change(text("x", "y", "z"), undefined)).stat).toBe("Removed file, 3 lines");
  expect(hunksOf(text("x", "y", "z"), undefined).map(hunk => hunk.range)).toEqual([undefined]);
  expect(hunksOf(text("x", "y"), "").map(hunk => hunk.range)).toEqual(["Removed at the end of the file"]);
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

test("a carriage return that ends a line is kept apart from its text, so the two endings differ", () => {
  expect(hunksOf("a\nb\n", "a\r\nb\r\n")[0]?.lines).toEqual([
    { kind: "del", number: 1, text: "a" },
    { kind: "del", number: 2, text: "b" },
    { kind: "add", number: 1, text: "a", cr: true },
    { kind: "add", number: 2, text: "b", cr: true },
  ]);
});
