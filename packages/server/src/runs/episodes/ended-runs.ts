import { endedStatuses } from "../../durable/history/inspect/trace.js";
import { readRunsById } from "../../durable/history/metadata.js";
import { readFacts } from "../../durable/history/summary/facts.js";
import { type ClassifiedRun, classifiedRun } from "../../durable/history/summary/run.js";
import { metadataOfRuns, type RunLibrary } from "../../durable/records.js";
import { safeFailure } from "../../durable/safe-failure.js";
import { postgresInterruptionStore } from "../../store/interruptions/store.js";
import { markEndSeen, type UnseenEnd, unseenEnds } from "../../store/saved/admitted/ended.js";
import { scheduleSkips } from "../../store/schedules/start.js";
import type { Deciding } from "../notices/decide.js";
import { pageSize, throughPages } from "../notices/pages.js";
import type { Trying } from "../notices/trying.js";

import { type EndedRun, recordEndedRun } from "./ended-run.js";

export interface SeeingEnds extends Pick<Deciding, "reads" | "transact"> {
  readonly library: Pick<RunLibrary, "listWorkflows">;
}

/** A page of the runs that ended unseen, each with how it ended as a list of runs says it. */
async function classifiedEnds({ reads, library }: SeeingEnds, after: string | undefined) {
  const ends = await unseenEnds(reads, {
    ended: endedStatuses,
    limit: pageSize,
    ...(after !== undefined && { after }),
  });
  const ids = ends.filter(({ isGone }) => !isGone).map(({ runId }) => runId);
  const listed = await readRunsById({ library, interruptions: postgresInterruptionStore(reads) }, ids);
  const facts = await readFacts({ db: reads, skips: scheduleSkips(reads) }, listed);
  const runs = new Map(listed.map(run => [run.id, classifiedRun(run, facts)]));
  return ends.map(end => ({ end, run: runs.get(end.runId) }));
}

/** The code that the library was given, which has none for a run that it gave up. */
async function failedCode({ library }: SeeingEnds, runId: string) {
  const [run] = await library.listWorkflows({ ...metadataOfRuns, workflowIDs: [runId], loadOutput: true });
  return run?.error ? safeFailure(run.error).code : undefined;
}

/** By the names that the run was admitted with, which the library keeps with it. */
async function endedRun(seeing: SeeingEnds, end: UnseenEnd, run: ClassifiedRun): Promise<EndedRun> {
  const { runId, rootTaskId, origin, isTest: test } = end;
  const { task = rootTaskId, automation, status, cause } = run;
  const code = status === "failed" && !cause ? await failedCode(seeing, runId) : undefined;
  return {
    ...{ runId, test, origin, classification: run },
    ...(code && { code }),
    task: { id: rootTaskId, name: task },
    ...(automation && { automation }),
  };
}

/** Mark the run as seen, with its failure if it has one. Answers whether one was stored. */
async function see(seeing: SeeingEnds, end: UnseenEnd, run: ClassifiedRun | undefined) {
  if (run ? !endedStatuses.includes(run.rawStatus) : !end.isGone) {
    // It went, or goes on again, since the page was read. The next look finds it as it is.
    return false;
  }
  const ended = run && (await endedRun(seeing, end, run));
  return seeing.transact(async ({ db }) => {
    const isFirst = await markEndSeen(db, end.runId);
    return isFirst && ended !== undefined && (await recordEndedRun(db, ended)) !== undefined;
  });
}

/**
 * Look at each run that has ended and that nobody has looked at, and store its failure if it has one, both in one
 * transaction. One that the library does not have any more is only marked: nothing says how it ended. Answers whether a
 * failure was stored.
 */
export async function seeEndedRuns(seeing: SeeingEnds, trying: Trying, stopping: AbortSignal) {
  let hasStored = false;
  const read = (after?: { readonly end: UnseenEnd }) =>
    trying({ msg: "ended runs not read" }, () => classifiedEnds(seeing, after?.end.runId));
  const work = async ({ end, run }: { readonly end: UnseenEnd; readonly run: ClassifiedRun | undefined }) => {
    const seen = await trying({ msg: "end of run not seen", runId: end.runId }, () => see(seeing, end, run));
    hasStored ||= seen === true;
  };
  await throughPages({ read, work, stopping });
  return hasStored;
}
