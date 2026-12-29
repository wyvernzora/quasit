import { expect, test } from "vitest";

import { ApiError } from "../../src/api/client.js";
import {
  barStatus,
  blockedText,
  buttonWords,
  notStored,
  revertFailure,
  draftChip,
  fileCount,
  publishedSub,
  revertAllWords,
  revertTaskWords,
} from "../../src/draft/words.js";

const commit = "c41a9e2f00000000000000000000000000000000";

test("Published names its commit and when it was made, with the year in another year", () => {
  const at = new Date(2026, 11, 12, 17, 5).getTime();
  expect(publishedSub(commit, at, new Date(2026, 11, 27, 9, 0).getTime())).toBe("c41a9e2, 12 Dec, 17:05");
  expect(publishedSub(commit, at, new Date(2027, 0, 2, 9, 0).getTime())).toBe("c41a9e2, 12 Dec 2026, 17:05");
  expect(publishedSub(commit, 0, at)).toBe("c41a9e2");
  expect(publishedSub(commit, undefined, at)).toBe("c41a9e2");
});

/** A draft changing `count` files, its last write or revert failing with `failure`. */
const draft = (count: number, failure?: string, reverting = false) => ({
  files: new Map([...Array(count).keys()].map(each => [String(each), "x"])),
  failure,
  reverting,
});

test("the header button shows the draft and counts its files while it changes any, else what the server runs", () => {
  expect(buttonWords(draft(1), { commit })).toEqual({
    draft: true,
    failed: false,
    label: "Draft",
    sub: "1 changed file",
  });
  expect(buttonWords(draft(6), { commit })).toEqual({
    draft: true,
    failed: false,
    label: "Draft",
    sub: "6 changed files",
  });
  expect(buttonWords(draft(0), { commit })).toEqual({
    draft: false,
    failed: false,
    label: "Published",
    sub: "c41a9e2",
  });
  expect(buttonWords(draft(0), {})).toEqual({ draft: false, failed: false, label: "Working tree", sub: undefined });
});

test("the header button says a failed write or revert is not stored, also with no changes shown", () => {
  expect(buttonWords(draft(2, "refused"), { commit })).toEqual({
    draft: true,
    failed: true,
    label: "Draft",
    sub: "Change not saved",
  });
  expect(buttonWords(draft(0, "refused", true), { commit })).toEqual({
    draft: false,
    failed: true,
    label: "Published",
    sub: "Revert not stored",
  });
});

test("a changed task's row counts its files", () => {
  expect(fileCount(1)).toBe("1 file");
  expect(fileCount(3)).toBe("3 files");
});

test("the task header's chip counts the draft's files that are the task's", () => {
  expect(draftChip(2)).toBe("Draft, 2 changed here");
  expect(draftChip(0)).toBe("Draft, unchanged here");
});

test("a revert asks first, counting the files, and the toast says what it did", () => {
  expect(revertTaskWords("helpdesk/route", 1, false)).toEqual({
    title: "Revert helpdesk/route to Published?",
    body: "Its 1 changed file returns to the published version. This cannot be undone.",
    done: "Reverted helpdesk/route to Published.",
  });
  expect(revertTaskWords("helpdesk/new", 2, true)).toEqual({
    title: "Remove helpdesk/new from the draft?",
    body: "It is not published, so its 2 files are lost. This cannot be undone.",
    done: "Removed helpdesk/new from the draft.",
  });
  expect(revertTaskWords("helpdesk/route", 3, false).body).toBe(
    "Its 3 changed files return to the published version. This cannot be undone.",
  );
  expect(revertAllWords(4)).toEqual({
    title: "Revert every change?",
    body: "The draft's 4 changed files are discarded. This cannot be undone.",
    done: "Reverted all changes.",
  });
  expect(revertAllWords(1).body).toBe("The draft's 1 changed file is discarded. This cannot be undone.");
});

test("a revert that could not be stored says so, on the header button too", () => {
  expect(revertFailure(new ApiError(503, "unavailable", "down"))).toBe(
    "The revert could not be stored. The server refused this: unavailable: down",
  );
  expect(revertFailure(new TypeError("Failed to fetch"))).toBe(
    "The revert could not be stored. The server did not answer.",
  );
  expect(notStored(true)).toBe("Revert not stored");
  expect(notStored(false)).toBe("Change not saved");
});

test("a draft with anything unsent or failed says why it cannot be published, in the Code tab's words", () => {
  expect(blockedText({ saving: false, failure: undefined })).toBeUndefined();
  expect(blockedText({ saving: true, failure: undefined })).toBe(barStatus(true, true, true));
  expect(blockedText({ saving: true, failure: "It failed." })).toBe("It failed.");
});
