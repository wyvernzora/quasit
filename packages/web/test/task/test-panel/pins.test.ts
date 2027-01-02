import { expect, test } from "vitest";

import { offerable, pinText, takeSource } from "../../../src/task/test-panel/pins.js";
import { byTarget, idOf, rowsOf } from "../../support/task-code.js";

const names = ["helpdesk/classify", "helpdesk/route", "kv/get", "kv/set", "crm/update_contact", "crm/find_contact"];
const recorded = byTarget(
  Object.fromEntries(names.map(name => [name, { answers: [{ output: { from: name } }], unanswered: 0 }])),
);

test("the offer pins the prompt tasks and the reads that a run recorded, once, and never a write nor a task's code", () => {
  const offered = (pinned: readonly string[]) =>
    offerable(rowsOf("helpdesk/triage"), recorded, new Set(pinned.map(name => idOf(name))));
  const reads = ["helpdesk/classify", "kv/get", "crm/find_contact"];
  expect(offered([])).toEqual(reads.map(name => idOf(name)));
  expect(offered(["kv/get", "crm/find_contact"])).toEqual([idOf("helpdesk/classify")]);
});

test("choosing a run takes its input, every default mode, and its answers over those typed for the same targets", () => {
  const typed = byTarget({ "kv/get": "{}", "loops/ping": '{"a":1}' });
  const found = { answers: [{ output: { change: -0 } }], unanswered: 0 };
  const taken = takeSource({ input: { ticket: -0 } }, byTarget({ "kv/get": found }), typed);
  expect([taken.input, taken.modes.size]).toEqual(['{\n  "ticket": -0\n}', 0]);
  expect(taken.mocks).toEqual(byTarget({ "kv/get": '{"change":-0}', "loops/ping": '{"a":1}' }));
});

test("a pinned row names the calls of the run that it leaves out, or says that it answers any input", () => {
  const [row = expect.fail()] = rowsOf("helpdesk/triage").filter(({ id }) => id === idOf("kv/get"));
  const answers = [{ input: { id: 1 }, output: {} }];
  expect(pinText({ answers, unanswered: 1 }, "r1", row)).toBe(
    "Answers 1 call as recorded in r1. Left out, as failed or not told: 1 call. A call with another input is refused.",
  );
  expect(pinText({ answers: [{ output: {} }], unanswered: 0 }, "r1", row)).toBe(
    "Answers any input with {}, recorded in r1.",
  );
});
