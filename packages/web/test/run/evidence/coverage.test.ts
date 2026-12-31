import { expect, it } from "vitest";

import { type CallCoverage, type CoveredCall, CoveragePanel } from "../../../src/run/evidence/coverage.js";
import { markup, textOf } from "../../support/markup.js";

/** Parsed and written again, it would lose the sign of the zero and put "2" before "10". */
const inputText = String.raw`{ "zone": -0, "note": "one\r\ntwo", "10": "later", "2": "sooner" }`;

const call = (coverage: CallCoverage, more: Partial<CoveredCall> = {}): CoveredCall => ({
  ...{ path: "0/0", name: "lookup", coverage, input: { value: inputText } },
  ...more,
});

const coverageText = (verdict: "complete" | "incomplete", ...calls: CoveredCall[]) =>
  textOf(markup(CoveragePanel, { coverage: { verdict, calls } }));

it("keeps a caught failure beside a later success with the same input", () => {
  const text = coverageText(
    "incomplete",
    call("failed", { error: "http" }),
    call("recorded", { path: "0/1", answers: [{ value: { found: 3 } }] }),
  );
  expect(text).toContain("Incomplete: the test cannot be answered as it stands.");
  expect(text).not.toContain("Complete:");
  expect(text).toContain("lookup 0/0 Recorded failure: http It has no answer");
  expect(text).toContain("lookup 0/1 Recorded answer It answers this exact input only.");
  expect(text.split(inputText)).toHaveLength(3);
});

it("shows the exact input of a single sample", () => {
  const text = coverageText("complete", call("recorded", { answers: [{ value: { found: 3 } }] }));
  expect(text).toContain("Complete: the test can be answered.");
  expect(text).toContain(`It answers this exact input only. Exact input ${inputText} Answer`);
});

it("tells calls without one answer apart, and a fixed mock from a recorded answer", () => {
  const text = coverageText(
    "incomplete",
    call("missing"),
    call("unanswered"),
    call("conflicting", { answers: [{ value: { found: 3 } }, { value: { found: 4 } }] }),
    { path: "0/3", name: "clock", coverage: "fixed", answers: [{ value: { now: 5 } }] },
  );
  expect(text).toContain("Missing No recorded call has this input.");
  expect(text).toContain("Unanswered The call has no recorded end.");
  expect(text).toMatch(/Conflicting answers .* Answer .*"found": 3.* Answer .*"found": 4/);
  expect(text).toMatch(/Fixed mock A configured reply, not a recorded answer\. Configured reply .*"now": 5/);
});
