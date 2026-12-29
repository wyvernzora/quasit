import { expect, test } from "vitest";

import { reviewChanges, showingText } from "../../src/review/changes.js";
import { changedPaths } from "../../src/review/owners.js";
import { fileDiff } from "../../src/task/history/file-diff.js";

const tasks = [{ name: "helpdesk/triage", path: "tasks/helpdesk/triage" }];

test("each file is counted against the deployed commit's text, as the History tab counts it", () => {
  const files = new Map<string, string | null>([
    ["tasks/helpdesk/triage/task.ts", "one\nthree\nfour\n"],
    ["tasks/helpdesk/triage/new.ts", "a\nb\n"],
    ["tasks/helpdesk/triage/gone.ts", null],
    ["tasks/helpdesk/triage/never.ts", null],
    ["constructor", "c\n"],
  ]);
  const deployed = {
    "tasks/helpdesk/triage/task.ts": "one\ntwo\nthree\n",
    "tasks/helpdesk/triage/gone.ts": "x\ny\nz\n",
  };
  const changes = reviewChanges(changedPaths(files, tasks), files, deployed);
  expect(changes.map(change => [change.label, fileDiff(change).stat])).toEqual([
    ["constructor", "New file, 1 line"],
    ["triage/gone.ts", "Removed file, 3 lines"],
    ["triage/never.ts", "Removed file, 0 lines"],
    ["triage/new.ts", "New file, 2 lines"],
    ["triage/task.ts", "+1 −1"],
  ]);
});

test("the line over the differences says whether all files are shown or the one chosen", () => {
  expect(showingText(3, undefined)).toBe("Showing all 3 files.");
  expect(showingText(1, undefined)).toBe("Showing 1 file.");
  expect(showingText(3, "triage/task.ts")).toBe("Showing triage/task.ts. Choose it again to show all files.");
});
