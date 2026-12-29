import { expect, test } from "vitest";

import { caseOf, sourceSelect } from "../../../src/task/test-panel/source-options.js";
import { savedCase } from "../../support/saved-cases.js";

const runId = "7f3a9c2e-0000-4000-8000-000000000000";
const taken = { pending: false, focus: false };
const late = savedCase("late", '{"input":{"a":1}}');
const cases = [savedCase("broken", "{"), late, savedCase("vip")];
const saved = { input: { a: 1 }, live: [], answers: {} };

test("the select lists Typed, the run while the panel has one, and each case that parses", () => {
  const labels = (source: Parameters<typeof sourceSelect>[0]) =>
    sourceSelect(source, cases).options.map(({ label }) => label);
  expect(labels(undefined)).toEqual(["Typed", "From case late.json", "From case vip.json"]);
  expect(labels({ ...taken, runId, choice: "typed" })).toEqual([
    "Typed",
    "From run 7f3a9c2e",
    "From case late.json",
    "From case vip.json",
  ]);
});

test("the select shows the source chosen, and Typed once the file of the case taken is gone", () => {
  const source = { ...taken, opened: { file: "late.json", saved }, choice: "case" } as const;
  expect(sourceSelect(source, cases).value).toBe("case:late.json");
  expect(sourceSelect(source, []).value).toBe("typed");
  expect(sourceSelect({ ...source, choice: "typed" }, cases).value).toBe("typed");
  expect(sourceSelect({ ...taken, runId, choice: "run" }, []).value).toBe("run");
  expect(sourceSelect(undefined, cases).value).toBe("typed");
});

test("an option names the case it takes", () => {
  expect(caseOf("case:late.json", cases)).toEqual({ file: "late.json", saved });
  expect(["typed", "run", "case:broken.json", "case:gone.json"].map(option => caseOf(option, cases))).toEqual(
    Array(4).fill(undefined),
  );
});
