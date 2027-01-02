import { expect, test } from "vitest";

import type { SavedTask } from "@quasit/api/internal";

import { type CaseTest, endingOf, resultWords } from "../../src/cases/verdict.js";
import type { Members } from "../../src/saved/members.js";
import { savedCase, savedTask } from "../support/saved-draft.js";
import { calledAs, toldRun } from "../support/told-runs.js";

type Judged = Extract<CaseTest, { readonly state: "judged" }>;

const judged = (given: Partial<Judged["judged"]> = {}, versions?: Judged["versions"]): Judged => ({
  ...{ state: "judged", runId: "r1", versions, ending: 'Got queue: "late"' },
  judged: {
    state: "judged",
    caseId: "c1",
    versionId: "c1-1",
    snapshotId: "s1",
    verdict: "passed",
    calls: [],
    ...given,
  },
});

const both = [savedTask({ taskId: "t1" }), savedTask({ taskId: "t2" })];

const draftOf = (tasks: readonly SavedTask[], { versionId = "c1-1", snapshotId = "s1" } = {}): Members => ({
  snapshotId,
  tasks: new Map(tasks.map(task => [task.taskId, task])),
  cases: [savedCase({ versionId })],
});

const stale = "Not run as it is now";

test.each<[string, Judged, Members | undefined, string]>([
  ["the same versions in another snapshot", judged({}, both), draftOf(both, { snapshotId: "s2" }), "Passed"],
  ["another version of the case", judged({}, both), draftOf(both, { versionId: "c1-2" }), stale],
  ["no such case", judged({}, both), { ...draftOf(both), cases: [] }, stale],
  [
    "another version of a task that it calls",
    judged({}, both),
    draftOf([...both, savedTask({ taskId: "t2", versionId: "new" })]),
    stale,
  ],
  ["no task that it calls", judged({}, both), draftOf(both.slice(0, 1)), stale],
  ["its own snapshot, where nobody can tell the versions", judged(), draftOf(both), "Passed"],
  ["another snapshot, where nobody can tell the versions", judged(), draftOf(both, { snapshotId: "s2" }), stale],
  ["nothing that is read", judged({}, both), undefined, stale],
])("a result counts while the draft has the versions of it: %s", (_, result, now, text) => {
  expect(resultWords(result, now).text).toBe(text);
});

const call = (name: string, mode: "pinned" | "refused" | "ran", missed = false) => ({ path: name, name, mode, missed });
const calls = [call("kv/get", "pinned"), call("mail/send", "refused"), call("ops/rank", "ran", true)];
const unasked = judged({ verdict: "incomplete", reason: "model_request" });
const ofPrompt = draftOf([savedTask({ taskId: "t1", driver: "inference" })]);

test.each<[CaseTest | undefined, Members | undefined, string, string | undefined]>([
  [undefined, undefined, "Not run yet", undefined],
  [judged(), draftOf(both), "Passed", undefined],
  [judged({ verdict: "failed", reason: "other_output" }), draftOf(both), "Failed", 'Got queue: "late"'],
  [
    judged({ verdict: "incomplete", reason: "uncovered_call", calls }),
    draftOf(both),
    "Not judged",
    "The case has no answer for mail/send.",
  ],
  [
    judged({ verdict: "incomplete", reason: "missed_answer", calls }),
    draftOf(both),
    "Not judged",
    "No answer of the case is for what ops/rank was given.",
  ],
  [unasked, draftOf(both), "Not judged", "It came to a prompt task that the case has no answer for."],
  [
    unasked,
    ofPrompt,
    "Not judged",
    "The model of this task answers another way each time, so no case of it can be judged.",
  ],
  [judged({ verdict: "failed", reason: "run_failed" }), undefined, stale, "An earlier version failed."],
  [
    { state: "unjudged", text: "The run is not there any more." },
    undefined,
    "No result",
    "The run is not there any more.",
  ],
])("the words of a result are those of the server's verdict: %#", (result, now, text, detail) => {
  expect(resultWords(result, now)).toMatchObject({ text, ...(detail !== undefined && { detail }) });
});

test("a run tells what it gave, or which call stopped it", () => {
  const ran = calledAs("0", { output: { queue: "late" } });
  expect(endingOf(toldRun({}, { tree: { calls: [ran] } }))).toBe('Got queue: "late"');
  const stopped = calledAs("0", { name: "mail/send", driver: "mcp", status: "failed", error: "not_allowed" });
  expect(endingOf(toldRun({ status: "failed" }, { tree: { calls: [stopped] } }))).toBe(
    "Stopped: mail/send: not_allowed",
  );
});
