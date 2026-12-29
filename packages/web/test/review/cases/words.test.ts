import { expect, test } from "vitest";

import type { ReviewCase } from "../../../src/review/cases/listed.js";
import { caseRow, casesSummary, ranText } from "../../../src/review/cases/words.js";
import { reviewCase } from "../../support/review-cases.js";

const notRun = reviewCase("a", { status: "not run" });
const running = reviewCase("b", { status: "running" });
const passed = reviewCase("c", { status: "passed" });
const failed = reviewCase("d", { status: "failed", got: { output: { group: "engineering" } } });
const broken = reviewCase("e", { status: "not run" }, "{");

test("the summary counts the cases that parse, those that failed before those that passed", () => {
  expect(casesSummary([])).toBe("No cases for these tasks.");
  expect(casesSummary([broken])).toBe("No cases that can run.");
  expect(casesSummary([notRun])).toBe("1 case, not run on this draft yet.");
  expect(casesSummary([notRun, notRun, broken])).toBe("2 cases, not run on this draft yet.");
  expect(casesSummary([notRun, passed, broken])).toBe("1 of 2 cases passed.");
  expect(casesSummary([passed, passed, failed])).toBe("1 of 3 cases failed.");
});

test("the summary says that cases run, unless one is known to have failed", () => {
  expect(casesSummary([notRun, running, broken])).toBe("Running the cases.");
  expect(casesSummary([passed, running])).toBe("Running the cases.");
  expect(casesSummary([failed, running])).toBe("1 of 2 cases failed.");
});

test("a row has the mark and the word of how its case stands", () => {
  const rows = [notRun, running, passed, failed].map(caseRow);
  expect(rows.map(({ icon, name, line }) => [icon, name, line])).toEqual([
    ["off", "Case a", "Not run"],
    ["running", "Case b", "Running"],
    ["ok", "Case c", "Passed"],
    ["failed", "Case d", 'Failed Got group: "engineering"'],
  ]);
});

test("a row says whether the draft adds or changes its case's file, before what a failed one got", () => {
  const line = (each: ReviewCase, mark: ReviewCase["mark"]) => caseRow({ ...each, mark }).line;
  expect(line(failed, "new")).toBe('Failed, new in this draft Got group: "engineering"');
  expect(line(passed, "changed")).toBe("Passed, changed in this draft");
  expect(line(broken, "new")).toBe("Does not parse, new in this draft");
  expect(line(broken, "changed")).toBe("Does not parse, changed in this draft");
});

test("a case that does not parse is named by its file", () => {
  expect(caseRow(broken)).toMatchObject({ icon: "off", name: "e.json", line: "Does not parse" });
});

test("the toast counts how many passed of how many ran", () => {
  expect(ranText({ passed: 2, ran: 3 })).toBe("2 of 3 cases passed on the draft.");
  expect(ranText({ passed: 1, ran: 1 })).toBe("1 of 1 case passed on the draft.");
});
