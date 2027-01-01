import { expect, test } from "vitest";

import { reviewChanges } from "../../src/review/changes.js";
import { changedPaths } from "../../src/review/owners.js";
import { fileDiff } from "../../src/task/history/file-diff.js";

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
  const changes = reviewChanges(changedPaths(files, ["tasks/helpdesk/triage"]), files, deployed);
  expect(changes.map(change => [change.label, fileDiff(change).stat])).toEqual([
    ["constructor", "New file, 1 line"],
    ["triage/gone.ts", "Removed file, 3 lines"],
    ["triage/never.ts", "Removed file, 0 lines"],
    ["triage/new.ts", "New file, 2 lines"],
    ["triage/task.ts", "+1 −1"],
  ]);
});
