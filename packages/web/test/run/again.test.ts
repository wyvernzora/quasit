import { expect, test } from "vitest";

import type { SavedRun, ToldRun } from "@quasit/api/internal";

import { runAgain } from "../../src/run/again.js";
import { callsOf } from "../../src/trace/saved-calls.js";
import { calledAs, toldRun } from "../support/told-runs.js";

const again = (told: ToldRun) => runAgain(told, callsOf(told.tree));

test("run again sends the input of the run's root under its task, and says that the live version runs", () => {
  const unknownCaller = calledAs("0/3/0", { input: { other: 1 } });
  const root = calledAs("0", { input: { ticket: 1 } });
  const { repeat, note } = again(toldRun({}, { tree: { calls: [unknownCaller, root] } }));
  expect(repeat).toEqual({ taskId: "t1", input: { ticket: 1 } });
  expect(note).toBe(
    "Run again runs the task as it is live now, which can be another version than the one that ran here.",
  );
});

test("a run that no person started says who did, and cannot be run again", () => {
  const rows: readonly (readonly [Partial<SavedRun>, string])[] = [
    [{ origin: "trigger", automation: { id: "w", name: "triage" } }, "This one was started by triage."],
    [{ origin: "failure" }, "This one was started by Quasit."],
    [{ origin: "trigger" }, "It is not known who started this one."],
  ];
  const told = rows.map(([run]) => again(toldRun(run)));
  expect(told.map(({ note }) => note)).toEqual(
    rows.map(([, who]) => "Run again is only for runs a person started. " + who),
  );
  expect(told.filter(({ repeat }) => repeat)).toEqual([]);
});

test("a run of which the input or the task is not told says why it cannot be run again", () => {
  const withoutInput = toldRun({}, { tree: { calls: [calledAs("0")] } });
  expect(again(withoutInput)).toEqual({ title: "The input of this run is not told, so it cannot be run again." });
  const damaged = toldRun({}, { selection: { state: "unproven", reason: "damaged" } });
  expect(again(damaged)).toEqual({
    title: "What was kept of what this run was started with is damaged, so it cannot be run again.",
  });
});
