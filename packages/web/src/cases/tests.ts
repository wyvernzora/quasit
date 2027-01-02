import { type CaseVersion, readTestResult } from "@quasit/api/internal";

import { describe, via } from "../api/client.js";
import { isNotThere, readRun } from "../run/read.js";
import { draft } from "../saved/members.js";
import { createStore } from "../saved/store.js";
import { NotStarted, startWanted } from "../task/test-panel/start.js";

import { type CaseTest, endingOf, type JudgedTest } from "./verdict.js";

/** The command that starts the cases of a task, one after the other. */
export const startAction = (taskId: string) => "case/" + taskId;

// shortcut: kept only while the page is loaded, since the API does not tell which run was the last test of a case.
/** The last test of each case that this page ran, by the ID of the case. */
const { store: tests, set: setTests } = createStore<ReadonlyMap<string, CaseTest>>(new Map());

/** The tasks of which cases are being run. */
const { store: running, set: setRunning } = createStore<ReadonlySet<string>>(new Set());

export const useCaseTests = tests.useSnapshot;
export const useIsRunning = (taskId: string) => running.useSnapshot().has(taskId);

const keep = (caseId: string, test: CaseTest) => {
  setTests(new Map(tests.snapshot()).set(caseId, test));
};

/** The test of a case as the Draft has it, which may do nothing for real and ask no model. */
function testOf(caseId: string) {
  const { snapshotId, tasks, cases } = draft.snapshot().value ?? {};
  const one = cases?.find(each => each.caseId === caseId);
  const task = one && tasks?.get(one.taskId);
  if (snapshotId === undefined || !task) {
    throw new NotStarted("Nothing was started, since the draft does not have the case any more.");
  }
  const may = { live: [], modelGrants: [] };
  return { snapshotId, versionId: task.versionId, asked: { root: task.taskId, may, given: { caseId } }, writes: [] };
}

const pollMs = 2_000;
/** How often in a row the result can fail to be read before the page leaves it. */
const mostFailures = 5;

/** What the server says of the test once it has ended. */
async function resultOf(runId: string) {
  for (let failures = 0; ;) {
    try {
      const result = await readTestResult(runId, { via });
      if (result.state !== "pending") {
        return result;
      }
      failures = 0;
    } catch (error) {
      failures += 1;
      if (isNotThere(error) || failures === mostFailures) {
        throw error;
      }
    }
    await new Promise(resolve => setTimeout(resolve, pollMs));
  }
}

/** The verdict, with what the run itself tells, which the verdict does without where that cannot be read. */
async function withRun(runId: string, judged: JudgedTest): Promise<CaseTest> {
  const told = await readRun(runId).catch(() => "gone" as const);
  if (told === "gone") {
    return { state: "judged", runId, judged };
  }
  const versions = told.selection.state === "proven" ? told.selection.tasks : undefined;
  return { state: "judged", runId, judged, versions, ending: endingOf(told) };
}

async function endOf(runId: string): Promise<CaseTest> {
  try {
    const result = await resultOf(runId);
    return result.state === "judged"
      ? await withRun(runId, result)
      : { state: "unjudged", runId, text: "The run is no test of the case." };
  } catch (error) {
    const text = isNotThere(error) ? "The run is not there any more." : "It could not be read: " + describe(error);
    return { state: "unjudged", runId, text };
  }
}

async function runCase({ caseId, taskId }: CaseVersion) {
  keep(caseId, { state: "starting" });
  const wanted = { taskId, action: startAction(taskId), testNow: () => testOf(caseId) };
  const { run, refusal = "It is not known whether the test was started. Look for it in Runs." } =
    await startWanted(wanted);
  if (run) {
    keep(caseId, { state: "running", runId: run.runId });
  }
  const test: CaseTest = run ? await endOf(run.runId) : { state: "unjudged", text: refusal };
  keep(caseId, test);
  return test;
}

/**
 * Run cases of a task one after the other, also if their tab is left meanwhile, and answer what came of each. Answers
 * nothing, and runs nothing, while others of the task are run.
 */
export async function runCases(taskId: string, cases: readonly CaseVersion[]) {
  if (running.snapshot().has(taskId)) {
    return undefined;
  }
  setRunning(new Set(running.snapshot()).add(taskId));
  const results: CaseTest[] = [];
  for (const each of cases) {
    results.push(await runCase(each));
  }
  setRunning(new Set([...running.snapshot()].filter(id => id !== taskId)));
  return results;
}
