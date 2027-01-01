import { isDeepStrictEqual } from "node:util";

import { codes, QuasitError } from "@quasit/core";

import type { AdmissionBasis, SelectedCase } from "../../durable/admission/selectors.js";
import type { Queryable } from "../../store/queryable.js";
import { type ActivatedPair, databaseNow } from "../../store/saved/operations/live.js";
import { readEvidence } from "../../store/saved/validation/evidence.js";
import type { Asked } from "../admit/asked.js";
import { testDigests } from "../admit/test-digests.js";
import type { TestedMembers } from "../check/queue.js";
import { contextFor } from "../check/rules.js";
import { type CheckEvidence, stillHolds } from "../check/run/evidence.js";
import type { ObjectId } from "../identity/ids.js";

import { RefusedStart } from "./refused.js";
import type { Admitting, TestBasis, TestStart } from "./start.js";

/** What a run rests on, and what it asks for by that. */
export interface StartBasis {
  readonly snapshotId: string;
  readonly asked: Asked;
  readonly selected: AdmissionBasis;
  /** Null for a live run, which rests on the one check that is of all that it reaches. */
  readonly test: TestBasis | null;
}

export const liveBasis = (live: ActivatedPair, root: ObjectId): StartBasis => ({
  snapshotId: live.snapshotId,
  asked: { kind: "live", root },
  selected: { kind: "live", activationId: live.activationId },
  test: null,
});

/** Whether the check of the test still says something, by what is in force in the transaction of `session`. */
export async function holdsNow(
  session: Queryable,
  admitting: Pick<Admitting, "contextOf">,
  { evidence, scope }: TestBasis,
) {
  const context = await contextFor(admitting, session, scope);
  return stillHolds(evidence, context, await databaseNow(session));
}

/** Nobody who names a check has to know whether it is another's, damaged or not there. */
async function namedEvidence(db: Queryable, { validationId, snapshotId }: TestStart, scope: TestedMembers) {
  try {
    return await readEvidence(db, validationId, { snapshotId, scope });
  } catch (error) {
    if (error instanceof QuasitError && (error.code === codes.internal || error.code === codes.invalid)) {
      return undefined;
    }
    throw error;
  }
}

function caseOf({ given }: TestStart, { subject }: CheckEvidence): SelectedCase | null {
  const found = "caseId" in given ? subject.cases.find(one => one.id === given.caseId) : undefined;
  return found ? { id: found.id, taskId: found.taskId, version: found.version, digest: found.digest } : null;
}

/** Throws a `RefusedStart` unless the check was of just this test and still holds. */
export async function testBasis(
  admitting: Pick<Admitting, "reads" | "contextOf">,
  start: TestStart,
): Promise<StartBasis> {
  const { snapshotId, root, may, given } = start;
  const refused = (code: string) => new RefusedStart({ code, kind: "check", id: start.validationId });
  const scope = { kind: "test", root, ...("caseId" in given && { caseId: given.caseId }) } as const;
  const evidence = await namedEvidence(admitting.reads, start, scope);
  const replayed = evidence && caseOf(start, evidence);
  const fixtures = "caseId" in given ? replayed : given.answers;
  if (!evidence || !fixtures) {
    throw refused("unknown_check");
  }
  const digests = testDigests(may, fixtures);
  if (!isDeepStrictEqual(evidence.context.test, digests)) {
    throw refused("other_test");
  }
  const test = { evidence, scope: { ...scope, test: digests } };
  if (!(await holdsNow(admitting.reads, admitting, test))) {
    throw refused("outdated_check");
  }
  const selectedCase = replayed ?? null;
  return {
    ...{ snapshotId, test },
    asked: { kind: "test", root, case: selectedCase, may },
    selected: { kind: "test", ...digests, case: selectedCase },
  };
}
