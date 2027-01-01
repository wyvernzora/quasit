import { rootPath } from "../../interruption/tree.js";
import type { KeyRing } from "../../key-ring.js";
import { answerWithin } from "../bounded-reads.js";
import { type MayRead, runTraceReader, type TraceFailure, traceLimits } from "../inspect/read.js";
import type { AskedRun } from "../inspect/stored.js";
import type { RunTrace } from "../inspect/trace.js";
import { readRunsById, type RunMetadata, stillThere } from "../metadata.js";
import type { SealedReads } from "../read-pool.js";
import type { RunFacts } from "../summary/classification.js";
import { readFacts, type RunSources } from "../summary/facts.js";
import { type ClassifiedRun, classifiedRun } from "../summary/run.js";
import { servedSummary } from "../summary/served.js";

import { buildRunTree } from "./build.js";
import type { CloseFact, RunFact } from "./facts.js";
import type { Disclosure, RunTree } from "./nodes.js";
import { factsOfTrace } from "./steps.js";

/**
 * Whether the conversation of a run may be shown to anyone. Both have to allow it. That of a test run may be shown
 * whatever they say.
 */
export interface ConversationRule {
  /** Whether the run was admitted with its conversation to be shown. No tree is answered if either fails or is late. */
  readonly atAdmission: boolean | ((id: string) => Promise<boolean>);
  /** What the server's own setting says now. */
  readonly now: () => boolean | Promise<boolean>;
}

export interface TreeSources extends RunSources {
  /** The sessions on which the saved steps are read. */
  readonly sessions: Pick<SealedReads, "readView">;
  readonly keys: KeyRing;
  readonly rule: ConversationRule;
}

/** Who asks for a tree. */
export interface Viewer {
  readonly mayRead: MayRead;
  readonly disclosure: Disclosure;
  /** Once it is aborted nothing further is read, and the answer is `unavailable`. */
  readonly signal?: AbortSignal;
}

export interface ToldRun {
  readonly run: ClassifiedRun;
  readonly tree: RunTree;
  /** Why the tree is not all of a run that ended. */
  readonly incomplete: RunTrace["incomplete"];
}

/** What is read of a run. The steps and their status are of one moment, and the rest is of a later one. */
interface Seen {
  readonly trace: RunTrace;
  readonly metadata: RunMetadata;
  readonly facts: RunFacts;
}

/**
 * What reads a run as a tree, for a person to see. It reads the steps as `runTraceReader` does, within these limits, and
 * each further look at the run has the limit of time too. `library` is asked for this one run alone, so it can be that
 * of `openSealedReads`, which ends each read itself. All is read once more if the run went on meanwhile.
 */
export function runTreeReader({ sessions, keys, rule, ...sources }: TreeSources, limits = traceLimits) {
  const readTrace = runTraceReader({ sessions, keys }, limits);
  const within = <T>(answer: Promise<T>) => answerWithin(answer, limits.timeoutMs);

  async function look(run: AskedRun, mayRead: MayRead, signal?: AbortSignal): Promise<Seen | TraceFailure> {
    const answer = await readTrace(run, mayRead, signal);
    if ("failure" in answer) {
      return answer;
    }
    const recorded = await within(recordedOf(sources, run.id, signal));
    if (!recorded) {
      return { failure: "unavailable" };
    }
    const { metadata, facts } = recorded;
    return metadata ? { ...answer, metadata, facts } : { failure: "missing_status" };
  }

  return async ({ id, epoch }: AskedRun, { mayRead, disclosure, signal }: Viewer): Promise<ToldRun | TraceFailure> => {
    const first = await look({ id, epoch }, mayRead, signal);
    const hasMoved = !("failure" in first) && first.trace.status !== first.metadata.status;
    const seen = hasMoved ? await look({ id, epoch }, mayRead, signal) : first;
    if ("failure" in seen) {
      return seen;
    }
    const run = runOfSteps(seen);
    const isShown = disclosure.conversation && (await within(mayShow(run, rule, signal)));
    return isShown === undefined
      ? { failure: "unavailable" }
      : toldRun(run, seen.trace, { ...disclosure, conversation: isShown });
  };
}

async function recordedOf(sources: RunSources, id: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const runs = await readRunsById(sources, [id]);
  signal?.throwIfAborted();
  const facts = await readFacts(sources, runs);
  signal?.throwIfAborted();
  const [metadata] = await stillThere(sources, runs);
  signal?.throwIfAborted();
  return { metadata, facts };
}

/** The run at the moment that its steps are of. It is read after them, so it can have ended since. */
function runOfSteps({ trace: { status }, metadata, facts }: Seen): ClassifiedRun {
  const isLater = metadata.status !== status;
  return classifiedRun({ ...metadata, status, ...(isLater && { completedAt: undefined }) }, facts);
}

async function mayShow({ id, test }: ClassifiedRun, { atAdmission, now }: ConversationRule, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (test) {
    return true;
  }
  const wasAllowed = typeof atAdmission === "boolean" ? atAdmission : await atAdmission(id);
  // Last, since the setting can change while the admission is asked.
  return wasAllowed && now();
}

function toldRun(asRecorded: ClassifiedRun, trace: RunTrace, disclosure: Disclosure): ToldRun {
  const facts = factsOfTrace(trace, disclosure.conversation);
  const root = facts.find((fact): fact is CloseFact => isEndOfRoot(fact));
  const run = agreeing(asRecorded, root);
  const summary = servedSummary(run);
  const isSkipped = run.status === "skipped" && facts.length === 0;
  // A run that was skipped has no root, and misses nothing.
  const incomplete = isSkipped ? trace.incomplete.filter(why => why !== "missing_end") : trace.incomplete;
  const isPartial = incomplete.includes("limit") || incomplete.includes("contradiction") || lacksRoot(run, facts);
  const error = summary.status === "running" ? undefined : root?.error;
  const known = { ...summary, ...(error !== undefined && { error }), ...(isPartial && { incomplete: true as const }) };
  return { run, tree: buildRunTree(known, facts, disclosure), incomplete };
}

/** A run can fail before its root is called, but not succeed. Of an interrupted one nobody knows. */
const lacksRoot = ({ status }: ClassifiedRun, facts: readonly RunFact[]) =>
  facts.length === 0 && (status === "succeeded" || status === "interrupted");

const isEndOfRoot = ({ type, path }: RunFact) => type === "close" && path === rootPath;

/** The end of the root is sealed and the library's status is not, so a run did not succeed if its root failed. */
function agreeing(run: ClassifiedRun, root: CloseFact | undefined): ClassifiedRun {
  const hasOtherEnd = root !== undefined && root.status !== "succeeded" && servedSummary(run).status === "succeeded";
  return hasOtherEnd ? { ...run, status: "failed" } : run;
}
