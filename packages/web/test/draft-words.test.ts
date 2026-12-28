import { expect, test } from "vitest";

import { buttonWords, draftChip, fileCount, publishedSub } from "../src/draft-words.js";

const commit = "c41a9e2f00000000000000000000000000000000";

test("Published names its commit and when it was made, with the year in another year", () => {
  const at = new Date(2026, 11, 12, 17, 5).getTime();
  expect(publishedSub(commit, at, new Date(2026, 11, 27, 9, 0).getTime())).toBe("c41a9e2, 12 Dec, 17:05");
  expect(publishedSub(commit, at, new Date(2027, 0, 2, 9, 0).getTime())).toBe("c41a9e2, 12 Dec 2026, 17:05");
  expect(publishedSub(commit, 0, at)).toBe("c41a9e2");
  expect(publishedSub(commit, undefined, at)).toBe("c41a9e2");
});

test("the header button shows the draft and counts its files while it changes any, else what the server runs", () => {
  expect(buttonWords(1, { commit })).toEqual({ draft: true, label: "Draft", sub: "1 changed file" });
  expect(buttonWords(6, { commit })).toEqual({ draft: true, label: "Draft", sub: "6 changed files" });
  expect(buttonWords(0, { commit })).toEqual({ draft: false, label: "Published", sub: "c41a9e2" });
  expect(buttonWords(0, {})).toEqual({ draft: false, label: "Working tree", sub: undefined });
});

test("a changed task's row counts its files", () => {
  expect(fileCount(1)).toBe("1 file");
  expect(fileCount(3)).toBe("3 files");
});

test("the task header's chip counts the draft's files that are the task's", () => {
  expect(draftChip(2)).toBe("Draft, 2 changed here");
  expect(draftChip(0)).toBe("Draft, unchanged here");
});
