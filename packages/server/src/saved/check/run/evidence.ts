import { codes, QuasitError } from "@quasit/core";

import type { ObjectId } from "../../identity/ids.js";
import { type CheckContext, contextIdOf } from "../context.js";
import { type CheckReport, taskVerdict, type UnresolvedEdge } from "../result.js";
import { type CheckSubject, subjectOf } from "../subject.js";

/** How long a completed test or review can be gone by, unless its context changes before. */
const validityMs = 60 * 60_000;

/** What nobody could ask while checking, and someone still has to accept. */
export interface OutstandingEdge extends UnresolvedEdge {
  readonly taskId: ObjectId;
}

/** That one exact subject was checked and nothing is wrong with it. It allows nothing by itself. */
export interface CheckEvidence {
  readonly subject: CheckSubject;
  /** The one that `subject.contextId` is of, with each destination and which contracts it had. */
  readonly context: CheckContext;
  readonly outstanding: readonly OutstandingEdge[];
  /** In epoch milliseconds of the database's clock. It no longer holds at `expiresAt`. */
  readonly checkedAt: number;
  readonly expiresAt: number;
}

/** How evidence is written down. */
export interface EvidenceCodec {
  readonly encode: (evidence: CheckEvidence) => Uint8Array;
  /** Throws for any bytes that `encode` does not give. */
  readonly decode: (bytes: Uint8Array) => CheckEvidence;
}

/** Whether nothing is wrong and nothing was left out, apart from what is outstanding. */
const isSound = ({ tasks, cases, workspace }: CheckReport) =>
  [workspace, ...cases].every(({ findings }) => findings.length === 0) &&
  tasks.every(task => taskVerdict({ ...task, unresolved: [] }) === "valid");

/** Nothing for a report that is no evidence of anything, whatever the author has to be told of it. */
export function evidenceOf(
  { subject, context, checkedAt }: Pick<CheckEvidence, "subject" | "context" | "checkedAt">,
  report: CheckReport,
): CheckEvidence | undefined {
  if (!isSound(report)) {
    return undefined;
  }
  const outstanding = report.tasks.flatMap(({ taskId, unresolved }) => unresolved.map(edge => ({ taskId, ...edge })));
  return { subject, context, outstanding, checkedAt, expiresAt: checkedAt + validityMs };
}

/** What the scope of a stored validation says of evidence. A save has none. */
export const storedScopes = { review: "full", test: "test", save: undefined } as const;

/** The columns beside stored evidence, with the digest of its snapshot. */
export interface EvidenceRow {
  readonly id: string;
  readonly snapshotId: string;
  readonly settingsId: string;
  readonly scope: string;
  readonly membershipDigest: string;
  readonly expiresAt: number;
}

/** Throws unless evidence says of itself what the row says of it, and its own parts agree. */
export function requireSameSubject({ subject, context, expiresAt }: CheckEvidence, row: EvidenceRow) {
  const isOfRow =
    subject.attemptId === row.id &&
    subject.snapshotId === row.snapshotId &&
    subject.membershipDigest === row.membershipDigest &&
    context.settings.id === row.settingsId &&
    expiresAt === row.expiresAt &&
    storedScopes[subject.scope.kind] === row.scope &&
    contextIdOf(context) === subject.contextId;
  if (!isOfRow) {
    throw new QuasitError(codes.internal, "Stored evidence is not of what it is stored for");
  }
  subjectOf(subject);
}
