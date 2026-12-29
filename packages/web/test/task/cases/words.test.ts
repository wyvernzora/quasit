import { expect, test } from "vitest";

import type { DraftState } from "../../../src/draft/store.js";
import { casesNote, ranText, runAllLabel } from "../../../src/task/cases/words.js";
import { savedCase } from "../../support/saved-cases.js";

const commit = "c41a9e2".padEnd(40, "0");
const draftOf = (status: DraftState["status"], ...paths: string[]) => ({
  status,
  files: new Map(paths.map(path => [path, "x"])),
});
const empty = draftOf("read");
const changed = draftOf("read", "tasks/other/task.ts");
const cases = "Cases are files in the task. ";
const changing = "Saving or changing one goes into a draft. ";

test("the note says what the results are for: the published commit, or the draft once it holds any file", () => {
  expect(casesNote(empty, commit)).toBe(cases + changing + "Results below are for Published c41a9e2.");
  expect(casesNote(changed, commit)).toBe(cases + changing + "Results below are for the draft.");
});

test("the note speaks of no draft on a server that keeps none, which may run a working tree", () => {
  const off = draftOf("off");
  expect(casesNote(off, commit)).toBe(cases + "Results below are for Published c41a9e2.");
  expect(casesNote(off, undefined)).toBe(cases + "Results below are for the working tree.");
  expect(casesNote(draftOf("unread"), commit)).toContain(changing);
});

test("the button counts the cases that can run, one in the singular", () => {
  const parses = savedCase("a");
  const broken = savedCase("b", "{");
  const labels = [[broken], [parses, broken], [parses, broken, parses]].map(runAllLabel);
  expect(labels).toEqual(["Run all 0 cases", "Run 1 case", "Run all 2 cases"]);
});

test("the toast counts the cases that passed of those that ran, and says against what", () => {
  expect(ranText({ passed: 1, ran: 2 }, empty, commit)).toBe("1 of 2 cases passed against Published.");
  expect(ranText({ passed: 1, ran: 1 }, changed, commit)).toBe("1 of 1 case passed against the draft.");
  expect(ranText({ passed: 0, ran: 2 }, empty, undefined)).toBe("0 of 2 cases passed against the working tree.");
});
