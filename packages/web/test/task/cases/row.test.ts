import { expect, test } from "vitest";

import type { CaseResult } from "../../../src/cases/results.js";
import { caseRow } from "../../../src/task/cases/row.js";
import { savedCase } from "../../support/saved-cases.js";

const refund = savedCase("refund", '{"expect":{"group":"billing","urgent":true,"note":{"id":1}}}');
const notRun = { status: "not run" } as const;
const expectsOf = (text: string) => caseRow(savedCase("a", text), notRun, undefined).expects;

test("a case's row has its name, its file and the output it expects in brief", () => {
  expect(caseRow(refund, notRun, undefined)).toEqual({
    ...{ title: "Case refund", sub: "refund.json", expects: 'Succeeded: group: "billing", urgent: true, …' },
    ...{ status: "notrun", last: "Not run yet", got: undefined },
  });
});

test("a case the draft adds or changes is marked beside its file, also one that does not parse", () => {
  const subs = [refund, savedCase("bad", "{")].flatMap(saved =>
    (["new", "changed", undefined] as const).map(mark => caseRow(saved, notRun, mark).sub),
  );
  expect(subs).toEqual([
    ...["refund.json, new in draft", "refund.json, changed in draft", "refund.json"],
    ...["bad.json, new in draft", "bad.json, changed in draft", "bad.json"],
  ]);
});

test("a case without an expected output expects only that its run succeeds", () => {
  expect(expectsOf("{}")).toBe("Succeeded");
  expect(expectsOf('{"expect":{}}')).toBe("Succeeded: {}");
});

test("a case that does not parse goes by its file and says so", () => {
  const row = caseRow(savedCase("a", "{"), notRun, undefined);
  expect(row).toMatchObject({ title: "a.json", expects: "Does not parse" });
});

test("a result reads as running, passed or failed with what the case got, a reason standing alone", () => {
  const shown = (result: CaseResult) => {
    const { status, last, got } = caseRow(refund, result, undefined);
    return [status, last, got];
  };
  expect(shown({ status: "running" })).toEqual(["running", "Running", undefined]);
  expect(shown({ status: "passed" })).toEqual(["succeeded", "Passed", undefined]);
  expect(shown({ status: "failed", got: { output: undefined } })).toEqual(["failed", "Failed", "Got no output"]);
  expect(shown({ status: "failed", got: { reason: "Busy." } })).toEqual(["failed", "Failed", "Busy."]);
});
