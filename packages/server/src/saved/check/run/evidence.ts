import { encodeJson } from "../../../durable/encode-json.js";
import type { Digest, ObjectId } from "../../identity/ids.js";
import { preparationAbis } from "../../prepare/product.js";
import { type CheckContext, checkersVersion, contextIdOf } from "../context.js";
import type { CheckRequest } from "../queue.js";
import { type CheckReport, taskVerdict, type UnresolvedEdge } from "../result.js";
import type { CheckSubject } from "../subject.js";

import { digestOf, digestOfSubject, keyOf } from "./subject.js";

/** How long a completed test or review can be gone by, unless its context changes before. */
const validityMs = 60 * 60_000;

const maxTextBytes = 64 * 1024 * 1024;

/** What nobody could ask while checking, and someone still has to accept. */
export interface OutstandingEdge extends UnresolvedEdge {
  readonly taskId: ObjectId;
}

/** That one exact subject was checked and nothing is wrong with it. It allows nothing by itself. */
export interface CheckEvidence {
  readonly subject: CheckSubject;
  /** `digestOfSubject`, from before the checker was asked. */
  readonly subjectDigest: Digest;
  /** The `checkersVersion` that it was made under. The codec has a version of its own for the form of the bytes. */
  readonly checkersVersion: number;
  /** The one that `subject.contextId` is of, with each destination and which contracts it had. */
  readonly context: CheckContext;
  readonly outstanding: readonly OutstandingEdge[];
  /** In epoch milliseconds of the database's clock. It no longer holds at `expiresAt`. */
  readonly checkedAt: number;
  readonly expiresAt: number;
  /**
   * Of all the above. It detects accidental change and authenticates nothing: whoever can write the row can write a
   * checksum that fits.
   */
  readonly checksum: Digest;
}

/** How evidence is written down. It holds no credential, no error of a provider and nothing that allows anything. */
export interface EvidenceCodec {
  /** The bytes name the version of their form, which is no concern of the checkers' version in the evidence. */
  readonly encode: (evidence: CheckEvidence) => Uint8Array;
  /** Reads every form that was ever stored, since evidence can be behind what is live, and throws for any other bytes. */
  readonly decode: (bytes: Uint8Array) => CheckEvidence;
}

function checksumOf(parts: Omit<CheckEvidence, "checksum">) {
  const { subjectDigest, checkersVersion, context, outstanding, checkedAt, expiresAt } = parts;
  const edges = outstanding.map(({ taskId, alias, connection, tool, contract, basis }) => [
    ...[taskId, alias, connection, tool, contract, basis],
  ]);
  const contextId = contextIdOf(context, checkersVersion);
  const covered = [subjectDigest, checkersVersion, contextId, edges, checkedAt, expiresAt];
  return digestOf(encodeJson(["quasit saved check evidence", ...covered], maxTextBytes));
}

/** Evidence with the checksum of what it says. */
export const sealed = (parts: Omit<CheckEvidence, "checksum">): CheckEvidence => ({
  ...parts,
  checksum: checksumOf(parts),
});

/** Whether nothing is wrong and nothing was left out, apart from what is outstanding. */
const isSound = ({ tasks, cases, workspace }: CheckReport) =>
  [workspace, ...cases].every(({ findings }) => findings.length === 0) &&
  tasks.every(task => taskVerdict({ ...task, unresolved: [] }) === "valid");

/** Nothing for a report that is no evidence of anything, whatever the author has to be told of it. */
export function evidenceOf(
  made: Pick<CheckEvidence, "subject" | "subjectDigest" | "context" | "checkedAt">,
  report: CheckReport,
): CheckEvidence | undefined {
  if (!isSound(report)) {
    return undefined;
  }
  const outstanding = report.tasks.flatMap(({ taskId, unresolved }) => unresolved.map(edge => ({ taskId, ...edge })));
  return sealed({ ...made, checkersVersion, outstanding, expiresAt: made.checkedAt + validityMs });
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

/** What someone wants evidence of. */
export type AskedSubject = Pick<CheckRequest, "snapshotId" | "scope">;

const saysOfRow = ({ subject, context, expiresAt }: CheckEvidence, row: EvidenceRow) =>
  subject.attemptId === row.id &&
  subject.snapshotId === row.snapshotId &&
  subject.membershipDigest === row.membershipDigest &&
  context.settings.id === row.settingsId &&
  storedScopes[subject.scope.kind] === row.scope &&
  expiresAt === row.expiresAt;

/** Whether the parts of evidence agree with each other, by the version of the checkers that it was made under. */
const isWhole = (evidence: CheckEvidence) =>
  evidence.checksum === checksumOf(evidence) &&
  evidence.subjectDigest === digestOfSubject(evidence.subject) &&
  evidence.subject.contextId === contextIdOf(evidence.context, evidence.checkersVersion);

/** Whether evidence is whole and of what its row and whoever asks for it say. That it still holds is another matter. */
export function isEvidenceOf(evidence: CheckEvidence, row: EvidenceRow, asked: AskedSubject) {
  const { contextId } = evidence.subject;
  return (
    isWhole(evidence) &&
    saysOfRow(evidence, row) &&
    keyOf(evidence.subject) === keyOf({ snapshotId: asked.snapshotId, contextId, scope: asked.scope })
  );
}

/** What this server prepares a task for, empty for a driver that it has none for, as `memberRows` has it. */
const abiOf = (driver: string) => (preparationAbis as Readonly<Record<string, string>>)[driver] ?? "";

/**
 * Whether evidence says anything for a new decision, by the context and the database's clock of that decision. Whatever
 * was checked under another version of the checkers has another context. What was prepared for another ABI than this
 * server's has to be prepared anew, and nobody has checked what comes of that.
 */
export const stillHolds = ({ subject, expiresAt }: CheckEvidence, context: CheckContext, now: number) =>
  subject.contextId === contextIdOf(context) &&
  now < expiresAt &&
  subject.tasks.every(({ driver, abi }) => abi === abiOf(driver));
