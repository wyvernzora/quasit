import type { Queryable } from "../../store/queryable.js";
import type { PublishedCheck } from "../../store/saved/admitted/basis.js";
import type { ActivatedPair } from "../../store/saved/operations/live.js";
import type { MemberRows } from "../../store/saved/validation/membership.js";
import { distinct } from "../activate/effect/reach.js";
import type { CheckReport, TaskReport } from "../check/result.js";
import type { CheckEvidence } from "../check/run/evidence.js";
import { assumedItems, sameConnections } from "../review/items.js";
import { reviewEvidence } from "../review/standing.js";

import { liveEvidence } from "./covering.js";

/** What keeps a check from being accepted, for whoever operates the server. It quotes nothing that an author wrote. */
export interface RecheckRefusal {
  readonly code: string;
  /** Nothing where no task is at fault alone, as for the name of a connection. */
  readonly taskId?: string;
}

/** What is live, and the publication or the rollback that made its code so. */
interface Publication {
  readonly live: ActivatedPair;
  readonly published: PublishedCheck;
}

const taskCodes = ({ findings, blockedBy, isLocalComplete }: TaskReport) => [
  ...findings.map(({ code }) => code),
  ...(blockedBy.length > 0 ? ["blocked_task"] : []),
  ...(isLocalComplete ? [] : ["unverified_task"]),
];

/** What a report says that is no evidence of anything. What is wrong with a case is told of its task. */
export function reportRefusals({ tasks, cases }: CheckReport, members: MemberRows["cases"]) {
  const owners = new Map<string, string>(members.map(({ id, taskId }) => [id, taskId]));
  const refusals: RecheckRefusal[] = [
    ...tasks.flatMap(task => taskCodes(task).map(code => ({ code, taskId: task.taskId }))),
    ...cases.flatMap(({ caseId, findings }) =>
      findings.map(({ code }) => ({ code, taskId: owners.get(caseId) ?? caseId })),
    ),
  ];
  return distinct(refusals);
}

/** Tasks that were prepared for an ABI before, and to other bytes than now. No release explains that. */
async function changedProducts(db: Queryable, live: ActivatedPair, { subject }: CheckEvidence) {
  const changed = new Set<string>();
  for await (const earlier of liveEvidence(db, live)) {
    const products = new Map(earlier.subject.tasks.map(({ id, abi, product }) => [id, { abi, product }]));
    subject.tasks
      .filter(({ id, abi, product }) => products.get(id)?.abi === abi && products.get(id)?.product !== product)
      .forEach(({ id }) => changed.add(id));
  }
  return [...changed];
}

/**
 * What nobody could ask while checking, and the publication did not assume. Its evidence has to have the same item,
 * whether its actor had to accept that or it was live before, and the connection has to lead where it led then, which
 * the ID of an item does not say.
 */
async function unreviewedItems(db: Queryable, { live, published }: Publication, evidence: CheckEvidence) {
  const reviewed = await reviewEvidence({ reads: db }, live, published.validationId);
  const assumed = new Set(assumedItems(reviewed).map(({ id }) => id));
  const unmoved = sameConnections(evidence, reviewed, "destination");
  return assumedItems(evidence).filter(({ id, connection }) => !assumed.has(id) || !unmoved.has(connection));
}

/**
 * Why evidence with nothing wrong cannot be accepted without a person, or nothing if it can. None of this ever changes,
 * so ask it before the decision.
 */
export async function evidenceRefusals(
  db: Queryable,
  publication: Publication,
  evidence: CheckEvidence,
): Promise<readonly RecheckRefusal[]> {
  const unreviewed = await unreviewedItems(db, publication, evidence);
  return distinct([
    ...(await changedProducts(db, publication.live, evidence)).map(taskId => ({ code: "changed_product", taskId })),
    ...unreviewed.map(({ taskId }) => ({ code: "unacknowledged_edge", taskId })),
  ]);
}
