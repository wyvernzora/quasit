import { codes, QuasitError } from "@quasit/core";

import type { Queryable } from "../../store/queryable.js";
import { publishedCheck } from "../../store/saved/admitted/basis.js";
import type { ActivatedPair } from "../../store/saved/operations/live.js";
import { type AcceptedCheck, acceptedChecks } from "../../store/saved/recheck/store.js";
import { type CheckedTask, wasChecked } from "../admit/terms.js";
import type { CheckEvidence } from "../check/run/evidence.js";
import { productsDigest } from "../identity/digest.js";
import { reviewEvidence } from "../review/standing.js";

/** A check that runs of live code can rest on. That of the publication itself needs no digest to be told by. */
type LiveCheck = Pick<AcceptedCheck, "validationId"> & Partial<AcceptedCheck>;

/**
 * The check of the publication that an activation goes back to, and then those that were accepted for that publication
 * since. None if nothing was published before it. A check of the same snapshot that nobody accepted is not among them.
 */
export async function liveChecks(db: Queryable, pair: ActivatedPair): Promise<readonly LiveCheck[]> {
  const published = await publishedCheck(db, pair);
  return published
    ? [{ validationId: published.validationId }, ...(await acceptedChecks(db, published.activationId))]
    : [];
}

/** Whether the evidence is of the products that the check was accepted for. */
export const isOfCheck = ({ subject }: CheckEvidence, check: LiveCheck) =>
  check.productsDigest === undefined || productsDigest(subject.tasks) === check.productsDigest;

/** What each of `liveChecks` has proven, read one at a time. Whether it still holds is not asked. */
export async function* liveEvidence(db: Queryable, pair: ActivatedPair): AsyncGenerator<CheckEvidence> {
  for (const check of await liveChecks(db, pair)) {
    const evidence = await reviewEvidence({ reads: db }, pair, check.validationId);
    if (!isOfCheck(evidence, check)) {
      throw new QuasitError(codes.internal, "An accepted check is not of the products that it was accepted for");
    }
    yield evidence;
  }
}

/**
 * For each of these runs of live code, by what it reaches, the one check that it rests on. Nothing of a run if none is of
 * all that it reaches, since two are never put together. A task that it does not reach stops nothing.
 */
export async function coveringChecks(
  db: Queryable,
  pair: ActivatedPair,
  runs: ReadonlyMap<string, readonly CheckedTask[]>,
): Promise<ReadonlyMap<string, CheckEvidence>> {
  const covering = new Map<string, CheckEvidence>();
  for await (const evidence of liveEvidence(db, pair)) {
    for (const [root, reached] of runs) {
      if (!covering.has(root) && reached.every(task => wasChecked(evidence.subject.tasks, task))) {
        covering.set(root, evidence);
      }
    }
    if (covering.size === runs.size) {
      break;
    }
  }
  return covering;
}

/** The one check that a run rests on which reaches these tasks. */
export async function coveringCheck(
  db: Queryable,
  pair: ActivatedPair,
  reached: readonly CheckedTask[],
): Promise<CheckEvidence | undefined> {
  return (await coveringChecks(db, pair, new Map([["", reached]]))).get("");
}
