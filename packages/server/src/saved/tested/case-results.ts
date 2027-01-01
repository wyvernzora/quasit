import { isDeepStrictEqual } from "node:util";

import type { RunSelectors, SelectedCase, SelectedTask } from "../../durable/admission/selectors.js";
import { oneAtATime } from "../../server/one-at-a-time.js";
import { admissionOf } from "../../store/saved/admitted/runs.js";
import { newestTests } from "../../store/saved/admitted/newest-tests.js";
import { type MemberRows, memberRows } from "../../store/saved/validation/membership.js";
import { testDigests } from "../admit/test-digests.js";
import { contextIdOf } from "../check/context.js";
import { evidenceFor } from "../read/proof.js";
import { refusalIn } from "../read/refusal.js";
import type { CaseResult, Reviewing } from "../review/reviewing.js";

import { testedCase, type TestSources } from "./prove.js";

/** What makes a test an exact replay of a case: it may do nothing but what the case answers. */
const replayOf = (one: SelectedCase | []) => testDigests({ live: [], modelGrants: [] }, one);

interface Candidate {
  readonly snapshotId: string;
  readonly tasks: ReadonlyMap<string, MemberRows["tasks"][number]>;
  readonly cases: ReadonlyMap<string, MemberRows["cases"][number]>;
}

/** Whether the candidate has the task as the run was admitted with it, and this server would prepare it alike. */
function hasTask({ tasks }: Candidate, { id, version, name, driver, authored, abi, product }: SelectedTask) {
  const member = tasks.get(id);
  return (
    member?.version === version &&
    member.name === name &&
    member.digest === authored &&
    member.driver === driver &&
    member.abi === abi &&
    member.product === product
  );
}

function hasCase({ cases }: Candidate, { id, version, digest, taskId }: SelectedCase) {
  const member = cases.get(id);
  return member?.version === version && member.digest === digest && member.taskId === taskId;
}

/** The case that the run replayed exactly, if all that the run was admitted with is in the candidate too. */
function replayedIn(candidate: Candidate, { basis, tasks }: RunSelectors): SelectedCase | undefined {
  if (basis.kind !== "test" || !basis.case) {
    return undefined;
  }
  const { case: one, permissions, fixtures } = basis;
  const isReplay = isDeepStrictEqual({ permissions, fixtures }, replayOf(one));
  return isReplay && hasCase(candidate, one) && tasks.every(task => hasTask(candidate, task)) ? one : undefined;
}

/**
 * The context that the test was checked in, without what the test itself adds to one. That leaves the context of a
 * review made in the same settings, grants, connections and tools. The evidence is the one whose checksum is sealed in
 * the run, so nobody can have put another context in its place.
 */
async function contextIdOfReview({ db }: TestSources, selectors: RunSelectors) {
  const { context, checkersVersion } = await evidenceFor(db, selectors);
  const { settings, generations, builtins, connections } = context;
  return contextIdOf({ settings, generations, builtins, connections }, checkersVersion);
}

/** What this test says of its case in the candidate, or nothing if it has not ended or is of something else. */
async function resultOf(sources: TestSources, candidate: Candidate, runId: string): Promise<CaseResult | undefined> {
  const admission = await admissionOf(sources.db, runId);
  const one = admission && !admission.isDeletionPlanned && replayedIn(candidate, admission.selectors);
  if (!one) {
    return undefined;
  }
  // It also proves the selectors that were just compared.
  const { verdict, selectors } = await testedCase(sources, admission);
  if (verdict.outcome === "pending") {
    return undefined;
  }
  return {
    ...{ caseId: one.id, versionId: one.version, snapshotId: candidate.snapshotId },
    ...{ contextId: await contextIdOfReview(sources, selectors), outcome: verdict.outcome, resultId: runId },
  };
}

const byId = <Member extends { readonly id: string }>(members: readonly Member[] = []) =>
  new Map(members.map(member => [member.id, member]));

async function resultsOf(sources: TestSources, { snapshotId, caseIds }: Parameters<Reviewing["caseResults"]>[0]) {
  const { db } = sources;
  const members = await memberRows(db, snapshotId);
  const candidate = { snapshotId, tasks: byId(members?.tasks), cases: byId(members?.cases) };
  const { permissions } = replayOf([]);
  const results: CaseResult[] = [];
  // One after another, since a run can have many steps and only few are read at once.
  for (const runId of await newestTests(db, { snapshotId, caseIds, permissions })) {
    const result = await resultOf(sources, candidate, runId).catch((error: unknown) => {
      if (!refusalIn(error)) {
        throw error;
      }
    });
    results.push(...(result ? [result] : []));
  }
  return results;
}

/**
 * What a review is told of its cases: of each the verdict on the last test that replays just this version of it, and
 * never on an earlier one. A test that is damaged says nothing. Rejects where the tests cannot be read now. Reviews
 * that are examined at once wait for each other.
 */
export function caseResultsFrom(sources: TestSources): Reviewing["caseResults"] {
  const reads = oneAtATime();
  return asked => reads.run(() => resultsOf(sources, asked));
}
