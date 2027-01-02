import { isDeepStrictEqual } from "node:util";

import { codes, QuasitError } from "@quasit/core";

import type { AdmissionBasis } from "../../durable/admission/selectors.js";
import type { GivenAnswer } from "../../durable/frames/saved-run/body.js";
import type { Queryable } from "../../store/queryable.js";
import { type ActivatedPair, databaseNow } from "../../store/saved/operations/live.js";
import { readEvidence } from "../../store/saved/validation/evidence.js";
import type { Asked } from "../admit/asked.js";
import { scopeOfTest } from "../admit/test-scope.js";
import { contextFor } from "../check/rules.js";
import { stillHolds } from "../check/run/evidence.js";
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
  /** Those that a test is given. The check has held those of a saved case to what they stand for. */
  readonly answers: readonly GivenAnswer[];
}

export const liveBasis = (live: ActivatedPair, root: ObjectId): StartBasis => ({
  snapshotId: live.snapshotId,
  asked: { kind: "live", root },
  selected: { kind: "live", activationId: live.activationId },
  test: null,
  answers: [],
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
async function namedEvidence(db: Queryable, { validationId, snapshotId, root, given }: TestStart) {
  const scope = { kind: "test", root, ...("caseId" in given && { caseId: given.caseId }) } as const;
  try {
    return await readEvidence(db, validationId, { snapshotId, scope });
  } catch (error) {
    if (error instanceof QuasitError && (error.code === codes.internal || error.code === codes.invalid)) {
      return undefined;
    }
    throw error;
  }
}

/** The same test as its check was told of, if it is asked for with the same. */
async function exactTest(db: Queryable, start: TestStart) {
  const scoped = await scopeOfTest(db, start.snapshotId, start);
  if (scoped.state === "scoped") {
    return scoped;
  }
  const isMalformed = scoped.state === "refused" && scoped.reason === "malformed";
  throw new RefusedStart(
    isMalformed
      ? { code: "unrecordable", kind: "task", id: start.root }
      : { code: "unknown_check", kind: "check", id: start.validationId },
  );
}

/** Throws a `RefusedStart` unless the check was of just this test and still holds. */
export async function testBasis(
  admitting: Pick<Admitting, "reads" | "contextOf">,
  start: TestStart,
): Promise<StartBasis> {
  const { reads } = admitting;
  const { snapshotId, root, may, given } = start;
  const refused = (code: string) => new RefusedStart({ code, kind: "check", id: start.validationId });
  const evidence = await namedEvidence(reads, start);
  if (!evidence) {
    throw refused("unknown_check");
  }
  const { scope, case: selectedCase } = await exactTest(reads, start);
  if (!isDeepStrictEqual(evidence.subject.scope, scope)) {
    throw refused("other_test");
  }
  const test = { evidence, scope };
  if (!(await holdsNow(reads, admitting, test))) {
    throw refused("outdated_check");
  }
  return {
    ...{ snapshotId, test, answers: "answers" in given ? given.answers : [] },
    asked: { kind: "test", root, case: selectedCase, may },
    selected: { kind: "test", ...scope.test, case: selectedCase },
  };
}
