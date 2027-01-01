import type { GetWorkflowsInput, WorkflowStatus, WorkflowStatusString } from "@dbos-inc/dbos-sdk";

import { guarded } from "../../store/failure.js";
import type { postgresInterruptionStore, RunInterruption } from "../../store/interruptions/store.js";
import { keptMs } from "../../store/saved/admitted/expired.js";
import { metadataOfRuns, type RunAttributes, type RunLibrary, type RunRecord, runRecord } from "../records.js";

/** A run as the library keeps it, without its input or result, and the mark it has if it was interrupted. */
export interface RunMetadata extends RunRecord {
  /** Epoch milliseconds, as are the other times but the timeout. */
  readonly createdAt: number;
  readonly updatedAt: number | undefined;
  readonly dequeuedAt: number | undefined;
  readonly completedAt: number | undefined;
  readonly timeoutMs: number | undefined;
  readonly deadline: number | undefined;
  readonly interruption: RunInterruption | undefined;
}

/** A place in the order of runs, which need not be that of a run that exists. */
export interface RunPosition {
  /** Whole epoch milliseconds, not negative. */
  readonly createdAt: number;
  readonly id: string;
}

export interface RunPageQuery {
  /** A positive integer. */
  readonly limit: number;
  /** Runs that have all of these. Their text is such as the database holds: no NUL and no lone surrogate. */
  readonly attributes?: RunAttributes;
  /** Runs that have one of these. */
  readonly statuses?: readonly [WorkflowStatusString, ...WorkflowStatusString[]];
  /** The page starts right after it. */
  readonly after?: RunPosition;
}

export interface RunMetadataPage {
  /** Fewer than the limit, or none, also while others follow: a workflow that names no application is left out. */
  readonly runs: RunMetadata[];
  /** The position of the last workflow that was looked at, when another follows it. */
  readonly next?: RunPosition;
}

export interface RunMetadataSources {
  readonly library: Pick<RunLibrary, "listWorkflows">;
  readonly interruptions: Pick<ReturnType<typeof postgresInterruptionStore>, "readMany">;
}

/** How many matching runs may have been created in one millisecond that a page ends or starts in. */
export const mostRunsInMillisecond = 1_000;

/**
 * One page of runs, newest first by creation time, then by ID in reverse code-unit order. It makes at most three reads
 * of the library's listing and one of the marks. These are no snapshot: a run can change between them, or be marked
 * after it was listed. Rejects if it has to read whole a millisecond that the page ends or starts in, and more than
 * `mostRunsInMillisecond` matching runs were created in it, since it could then miss one.
 */
export async function readRunPage(
  { library, interruptions }: RunMetadataSources,
  { limit, attributes, statuses, after }: RunPageQuery,
): Promise<RunMetadataPage> {
  // Asynchronous, so that a source that throws at once fails as one that rejects.
  const ask = async (selection: Parameters<List>[0]) =>
    library.listWorkflows({
      ...metadataOfRuns,
      ...(attributes && { attributes }),
      ...(statuses && { status: [...statuses] }),
      ...selection,
    });
  const marksOf = async (ids: readonly string[]) => interruptions.readMany(ids);
  const list: List = selection => guarded(ask(selection));
  const found = (await listAfter(list, limit + 1, after)).sort(newerFirst);
  const page = found.slice(0, limit);
  const own = page.filter(isOwnRun);
  const marks = await guarded(marksOf(own.map(run => run.workflowID)));
  const runs = own.map(run => runMetadata(run, marks.get(run.workflowID)));
  const last = page.at(-1);
  return { runs, ...(found.length > limit && last && { next: { createdAt: last.createdAt, id: last.workflowID } }) };
}

/** As `readRunPage`, those of these runs that there are, in no order, in one read of the listing and one of the marks. */
export async function readRunsById(
  { library, interruptions }: RunMetadataSources,
  ids: readonly string[],
): Promise<RunMetadata[]> {
  if (ids.length === 0) {
    return [];
  }
  const ask = async () => library.listWorkflows({ ...metadataOfRuns, workflowIDs: [...ids] });
  const marksOf = async () => interruptions.readMany(ids);
  const found = (await guarded(ask())).filter(isOwnRun);
  const marks = await guarded(marksOf());
  return found.map(run => runMetadata(run, marks.get(run.workflowID)));
}

/** As much as the clock of this process may differ from that of the database. */
const clockSlackMs = 86_400_000;

/**
 * Those of these runs that are still there, in their order. One that is old enough to be deleted can be gone with what
 * was recorded of it before that was read, and would then be told as another end than it had. Only for such runs is the
 * listing read again.
 */
export async function stillThere(
  { library }: Pick<RunMetadataSources, "library">,
  runs: readonly RunMetadata[],
): Promise<RunMetadata[]> {
  const oldSince = Date.now() - keptMs + clockSlackMs;
  const old = new Set(runs.filter(({ completedAt = Infinity }) => completedAt < oldSince).map(({ id }) => id));
  if (old.size === 0) {
    return [...runs];
  }
  const ask = async () => library.listWorkflows({ ...metadataOfRuns, workflowIDs: [...old] });
  const found = new Set((await guarded(ask())).map(({ workflowID }) => workflowID));
  return runs.filter(({ id }) => !old.has(id) || found.has(id));
}

/** The library's own filter also lets a workflow pass that names no application. */
const isOwnRun = ({ applicationName, workflowName }: WorkflowStatus) =>
  applicationName === metadataOfRuns.applicationName && workflowName === metadataOfRuns.workflowName;

/** Lists the matching runs that are also in the selection. */
type List = (
  selection: Pick<GetWorkflowsInput, "startTime" | "endTime" | "limit" | "sortDesc">,
) => Promise<WorkflowStatus[]>;

/** The first `wanted` runs after the position, or all if there are fewer. Others can be among them, all after these. */
async function listAfter(list: List, wanted: number, after: RunPosition | undefined) {
  if (!after) {
    return listNewest(list, wanted);
  }
  const sameMillisecond = await listMillisecond(list, after.createdAt);
  const following = sameMillisecond.filter(run => run.workflowID < after.id);
  const missing = wanted - following.length;
  return missing > 0 ? [...following, ...(await listNewest(list, missing, after.createdAt - 1))] : following;
}

/**
 * The newest `wanted` runs created no later than `until`. The library orders by creation time alone, so its limit takes
 * any of the runs of the last millisecond. That is read whole if more than the very last run is of it: the last one only
 * tells that a run follows the page.
 */
async function listNewest(list: List, wanted: number, until?: number) {
  const newest = await list({ sortDesc: true, limit: wanted, ...(until !== undefined && { endTime: isoTime(until) }) });
  const [beforeLast, last] = newest.slice(-2);
  if (newest.length < wanted || !last || beforeLast?.createdAt !== last.createdAt) {
    return newest;
  }
  const whole = await listMillisecond(list, last.createdAt);
  // Those listed before stay, since fewer runs than wanted would say that none follows the page.
  return [...new Map([...newest, ...whole].map(run => [run.workflowID, run])).values()];
}

async function listMillisecond(list: List, createdAt: number) {
  const time = isoTime(createdAt);
  const runs = await list({ startTime: time, endTime: time, limit: mostRunsInMillisecond + 1 });
  if (runs.length > mostRunsInMillisecond) {
    throw new Error(`More than ${String(mostRunsInMillisecond)} runs were created in one millisecond`);
  }
  return runs;
}

const isoTime = (time: number) => new Date(time).toISOString();

function newerFirst(a: WorkflowStatus, b: WorkflowStatus) {
  return b.createdAt - a.createdAt || (a.workflowID < b.workflowID ? 1 : -1);
}

function runMetadata(run: WorkflowStatus, interruption: RunInterruption | undefined): RunMetadata {
  return {
    ...runRecord(run),
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    dequeuedAt: run.dequeuedAt,
    completedAt: run.completedAt,
    timeoutMs: run.timeoutMS,
    deadline: run.deadlineEpochMS,
    interruption,
  };
}
