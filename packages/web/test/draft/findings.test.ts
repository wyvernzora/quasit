import { expect, test } from "vitest";

import type { DraftCheck } from "@quasit/api/internal";

import { reduceEdits } from "../../src/draft/edits/reduce.js";
import { openEdits } from "../../src/draft/edits/state.js";
import { errorsOf, foundOf } from "../../src/draft/findings.js";
import { valuesOf } from "../../src/draft/task-values.js";
import { headsOf } from "../support/saved-api.js";
import { savedTask } from "../support/saved-draft.js";

const heads = headsOf();
const opened = { edits: openEdits({ ...heads, versionId: "t1-1", values: valuesOf(savedTask()) }), isGone: false };
const reportOf = (taskId: string, ...findings: object[]) => ({
  ...{ taskId, verdict: "invalid", findings, omittedFindings: 0 },
});
const checkOf = (given: object, ...tasks: object[]) => {
  const scope = { snapshotId: heads.draftId };
  return { heads, last: { scope, isCurrent: true, report: { tasks }, ...given } } as unknown as DraftCheck;
};
const own = reportOf(
  "t1",
  { field: "source", line: 3, message: "Not a number." },
  { field: "source", line: 4, message: "Type '…'.", code: "TS2322" },
  { field: "tools", alias: "get", message: "Needs a namespace." },
);

test("a finding stands at its field and line, and goes once the text is another", () => {
  const found = foundOf("t1", opened, "t1-1", {
    check: checkOf({}, own, { ...reportOf("t2", {}), omittedFindings: 2 }),
    checked: undefined,
    heads,
  });
  expect(found).toMatchObject({ state: "found", elsewhere: 3 });
  expect([errorsOf(found, "source"), errorsOf(found, "tools", "get"), errorsOf(found, "tools", "set")]).toEqual([
    "Line 3: Not a number.; Line 4: Type '…'. TS2322",
    "get: Needs a namespace.",
    undefined,
  ]);
  const edits = reduceEdits(opened.edits, { type: "edited", changes: { source: "B" } });
  const typed = { ...opened, edits };
  const after = foundOf("t1", typed, "t1-1", { check: checkOf({}, own), checked: undefined, heads });
  expect([after.state, errorsOf(after, "source")]).toEqual(["reading", undefined]);
  // Saved by now, while the draft is shown as it was before.
  expect(foundOf("t1", opened, "t1-0", { check: checkOf({}, own), checked: undefined, heads }).state).toBe("reading");
});

test.each([
  ["of other tasks alone", checkOf({}, reportOf("t2")), "unchecked"],
  ["of an earlier draft", checkOf({ scope: { snapshotId: "d0" } }, own), "unchecked"],
  ["of other settings", checkOf({ isCurrent: false }, own), "unchecked"],
  ["told before the settings were changed", { ...checkOf({}, own), heads: headsOf({ liveId: "a0" }) }, "unchecked"],
  ["before another that goes on", { ...checkOf({ isCurrent: false }, own), pending: {} }, "reading"],
  ["not read yet", undefined, "reading"],
])("a check %s says nothing of the task", (_, check, state) => {
  const checks = { check: check as DraftCheck | undefined, checked: undefined, heads };
  expect(foundOf("t1", opened, "t1-1", checks)).toEqual({ state });
  const checked = { ...heads, snapshotId: heads.draftId, report: { tasks: [own] } as never };
  expect(foundOf("t1", opened, "t1-1", { ...checks, checked })).toMatchObject({ state: "found" });
});
