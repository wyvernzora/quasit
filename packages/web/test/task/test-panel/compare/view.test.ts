import { expect, test } from "vitest";

import type { ToldRun } from "@quasit/api/internal";

import { TestCompare } from "../../../../src/task/test-panel/compare/view.js";
import { markup, textOf } from "../../../support/markup.js";
import { toldRun } from "../../../support/told-runs.js";

test.each<[ToldRun, string]>([
  [toldRun({ status: "running" }, { incomplete: ["active"] }), "Test 2 has not ended, so it is not compared yet."],
  [toldRun({}, { incomplete: ["contradiction"] }), "What was kept of test 2 does not agree with itself"],
  [toldRun({}, { selection: { state: "unproven", reason: "damaged" } }), "is damaged, so test 2 is not compared."],
  [toldRun({}, { selection: { state: "unproven", reason: "unavailable" } }), "in time, so test 2 is not compared yet."],
])("a test of which not all is known for sure is not compared, and the panel says why", (told, why) => {
  const tests = ["r2", "r1"].map((runId, index) => ({ n: 2 - index, runId, versionId: "v1", answers: [] }));
  const answers = new Map([
    ["r1", toldRun()],
    ["r2", told],
  ]);
  const shown = textOf(markup(TestCompare, { tests, answers, failures: new Map() }));
  expect(shown).toContain(why);
  expect(shown).not.toContain("Same input");
});
