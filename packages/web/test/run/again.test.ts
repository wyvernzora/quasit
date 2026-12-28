import { expect, test } from "vitest";

import type { RunSummary } from "../../src/api/client.js";
import { runAgain } from "../../src/run/again.js";

const run = (extra: Partial<RunSummary>): RunSummary => ({
  ...{ runId: "r", task: "a/b", startedAt: 0, status: "failed", origin: "request" },
  ...extra,
});
const input = { value: { ticket: { id: 1 } } };

test("only a run a person started by hand can run again, and the others say who started them", () => {
  expect(runAgain(run({}), input)).toEqual({ enabled: true });
  expect(runAgain(run({ test: true }), input)).toEqual({ enabled: false });
  const note = (extra: Partial<RunSummary>) => runAgain(run(extra), input).note;
  expect(note({ origin: "trigger", workflow: { id: "w", name: "triage-new-tickets" } })).toBe(
    "Run again is only for runs a person started. This one was started by triage-new-tickets.",
  );
  expect(note({ origin: "failure", failedRun: "0f3a9c21-7b44" })).toBe(
    "Run again is only for runs a person started. This one was started by 0f3a9c21.",
  );
  expect(note({ origin: "failure" })).toBe(
    "Run again is only for runs a person started. This one was started by Quasit.",
  );
  expect(runAgain(run({ origin: "trigger" }), input).title).toBe("Only a run a person started can be run again.");
});

test("a run whose input was not recorded whole cannot run again, since running again sends it", () => {
  const refused = { enabled: false, title: "This run's input was not kept whole, so it cannot be run again." };
  expect(runAgain(run({}), undefined)).toEqual(refused);
  expect(runAgain(run({}), { redacted: true })).toEqual(refused);
  expect(runAgain(run({}), { value: { a: 1 }, redactedPaths: [["a"]] })).toEqual(refused);
  expect(runAgain(run({}), { value: { a: 1 }, redactedPaths: [] })).toEqual({ enabled: true });
});

test("a run being started again cannot be started again until that request settles", () => {
  expect(runAgain(run({}), input, true)).toEqual({ enabled: false, title: "Starting it again…" });
  expect(runAgain(run({}), input, false)).toEqual({ enabled: true });
});
