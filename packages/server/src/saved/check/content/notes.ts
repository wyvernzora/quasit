import type { ObjectId } from "../../identity/ids.js";
import { maxFindings, maxMessage } from "../answer.js";
import type { CheckFinding, Findings, UnresolvedEdge } from "../result.js";
import type { SubjectTask } from "../subject.js";

/** What is found of one task while it is checked. */
export interface TaskNotes {
  readonly member: SubjectTask;
  readonly findings: CheckFinding[];
  readonly unresolved: UnresolvedEdge[];
  /** Whether something that this task alone decides could not be checked. */
  isPartial: boolean;
}

/** As many as a report lists, with a count of the others. */
export const bounded = (found: readonly CheckFinding[]): Findings => ({
  findings: found
    .slice(0, maxFindings)
    .map(finding => ({ ...finding, message: finding.message.slice(0, maxMessage).toWellFormed() })),
  omitted: Math.max(0, found.length - maxFindings),
});

/** The one name of a target, whatever it is called. */
export const targetKey = (target: { readonly kind: string; readonly id: ObjectId; readonly tool?: string }) =>
  JSON.stringify([target.kind, target.id, target.tool ?? null]);
