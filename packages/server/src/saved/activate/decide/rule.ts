import { randomUUID } from "node:crypto";

import type { CheckContext } from "../../check/context.js";
import type { CheckFailure } from "../../check/result.js";
import type { OperationIntent } from "../command/request.js";
import type { Situation } from "../effect/situation.js";
import type { AppliedChanges } from "../settings/apply.js";

import { type OperationRule, type ScopedCheck, scopedCheck } from "./evidence.js";
import type { Judgement } from "./judgement.js";
import type { Rejection } from "./rejection.js";
import { type Expansion, findingsOf, type Reduction } from "./restriction.js";
import { verify, type VerifyOptions } from "./verify.js";

/** Both sides of a change, with what it does between them. */
export interface Change {
  readonly before: Situation;
  readonly after: Situation;
  readonly applied: AppliedChanges;
  readonly judgement: Judgement;
}

/** What a change is checked for, if it has to be. */
export interface Asked {
  readonly intent: OperationIntent;
  readonly actor: string;
  readonly snapshotId: string;
  /** Of the proposed settings. */
  readonly context: CheckContext;
}

/** That a change may be made, and why. */
export interface Allowed {
  readonly state: "allowed";
  readonly rule: OperationRule;
  readonly reductions: readonly Reduction[];
  readonly expansions: readonly Expansion[];
  readonly check: ScopedCheck | null;
}

export type Ruling =
  | Allowed
  | { readonly state: "rejected"; readonly rejections: readonly Rejection[] }
  | { readonly state: "unavailable"; readonly reason: CheckFailure };

/** What is wrong with the change as a whole, or nothing. */
function brokenBy({ before, after, judgement }: Change): readonly Rejection[] {
  // Nothing of one name could be reached any more, by a workflow that is switched on later either.
  const isAmbiguous = after.projections === undefined && before.projections !== undefined;
  return isAmbiguous ? [{ code: "ambiguous_name" }] : judgement.broken;
}

/** The connections that lead where they lead today, as whom they do today. */
function unmovedIn({ before, after }: Change): ReadonlySet<string> {
  const leadsTo = ({ connections }: Situation, id: string) => {
    const connection = connections.get(id);
    const { driver, address, auth } = connection ?? {};
    return JSON.stringify([driver, address, auth?.header, auth?.secret, auth?.account]);
  };
  const ids = [...after.connections.keys()];
  return new Set(ids.filter(id => before.connections.has(id) && leadsTo(before, id) === leadsTo(after, id)));
}

async function checked(options: VerifyOptions, change: Change, asked: Asked) {
  const { unchecked } = change.judgement;
  if (unchecked.length === 0) {
    return { state: "verified", check: null } as const;
  }
  const { actor, snapshotId, context } = asked;
  const subject = { attemptId: randomUUID(), actor, snapshotId, context, unchecked, unmoved: unmovedIn(change) };
  const result = await verify(options, subject);
  return result.state === "verified"
    ? ({ state: "verified", check: scopedCheck(result.verification, context) } as const)
    : result;
}

/**
 * Whether the change may be made. One that only takes away is allowed by what the two settings say, so it can be made
 * while every server is away and whatever it breaks. That it does is never taken from the operator.
 */
export async function ruleOn(options: VerifyOptions, change: Change, asked: Asked): Promise<Ruling> {
  const { before, applied } = change;
  const findings = findingsOf(before.settings, before.held, applied);
  if (asked.intent === "restrict") {
    return findings.expansions.length === 0
      ? { state: "allowed", rule: "restriction", ...findings, check: null }
      : {
          state: "rejected",
          rejections: findings.expansions.map(expansion => ({ code: "not_a_restriction", ...expansion })),
        };
  }
  const broken = brokenBy(change);
  if (broken.length > 0) {
    return { state: "rejected", rejections: broken };
  }
  const result = await checked(options, change, asked);
  return result.state === "verified"
    ? { state: "allowed", rule: "configuration", ...findings, check: result.check }
    : result;
}
