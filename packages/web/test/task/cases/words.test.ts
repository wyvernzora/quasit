import { expect, test } from "vitest";

import type { CaseTest } from "../../../src/cases/verdict.js";
import { ranText } from "../../../src/task/cases/words.js";
import { savedCase, savedTask } from "../../support/saved-draft.js";

const passedIn = (snapshotId: string, caseId: string): CaseTest => ({
  ...{ state: "judged", runId: "r1" },
  judged: { ...{ state: "judged", verdict: "passed", calls: [] }, ...{ caseId, versionId: caseId + "-1", snapshotId } },
});

test("a case is only told as passed for what the draft has of it", () => {
  const cases = ["c1", "c2"].map(caseId => savedCase({ caseId, versionId: caseId + "-1" }));
  const now = { snapshotId: "s2", tasks: new Map([["t1", savedTask()]]), cases };
  const tests = [passedIn("s1", "c1"), passedIn("s2", "c2")];
  expect(ranText(cases, { tests, refusals: [] }, now)).toBe("1 of 2 cases passed.");
  expect(ranText(cases.slice(0, 1), { tests: tests.slice(0, 1), refusals: [] }, now)).toBe(
    "Case late: not run as it is now.",
  );
  expect(ranText(cases.slice(1), { tests: tests.slice(1), refusals: [] }, now)).toBe("Case late: passed.");
});

test("the toast counts the cases that were asked for, and says which part of them was not run, and why", () => {
  const cases = ["c1", "c2", "c3"].map(caseId => savedCase({ caseId, versionId: caseId + "-1" }));
  const now = { snapshotId: "s2", tasks: new Map([["t1", savedTask()]]), cases };
  const why = "Nothing was started.";
  const ran = { tests: [passedIn("s2", "c1")], refusals: [why, why] };
  expect(ranText(cases, ran, now)).toBe("1 of 3 cases passed. 2 were not run: Nothing was started.");
  expect(ranText(cases.slice(0, 2), ran, now)).toBe("1 of 2 cases passed. 1 was not run: Nothing was started.");
  const none = { tests: [], refusals: [why] };
  expect(ranText(cases.slice(0, 1), none, now)).toBe("Case late was not run: Nothing was started.");
});
