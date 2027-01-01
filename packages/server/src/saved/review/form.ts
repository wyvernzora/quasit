import { createHash } from "node:crypto";

import { Ajv2020 } from "ajv/dist/2020.js";

import { codes, QuasitError } from "@quasit/core";

import type { Identity } from "../changes/protected.js";
import { list, object } from "../check/answer.js";

import type { Review } from "./basis.js";
import type { ReviewSelection, StoredReview } from "./stored.js";

/** Change it whenever the form of what is written changes, and go on to read the forms before it. */
const formVersion = 1;

const maxBasisBytes = 16 * 1024 * 1024;

/** A case that passed, and the result that says so. */
export interface PassedCase {
  readonly caseId: string;
  readonly versionId: string;
  /** An opaque ID of whoever executes cases. */
  readonly resultId: string;
}

/** What a review was finished on, beside the evidence of its check. */
export interface ReviewBasis {
  /** What no later save may touch. Null for a rollback. */
  readonly protected: readonly Identity[] | null;
  readonly cases: readonly PassedCase[];
  /** The IDs of what the actor has to acknowledge. */
  readonly required: readonly string[];
  /** The workflows, and null for the failure task, that could not start before the candidate either. */
  readonly blocked: readonly (string | null)[];
}

/** The columns of a finished review that its basis is bound to. */
type Bound = ReviewSelection & { readonly expiresAt: number; readonly validationId: string };

const text = { type: "string" };

const tuple = (...prefixItems: object[]) => ({
  type: "array",
  prefixItems,
  items: false,
  minItems: prefixItems.length,
});
const identity = {
  oneOf: [
    tuple({ enum: ["task", "task name", "case", "case inventory"] satisfies Identity[0][] }, text),
    tuple({ const: "case name" satisfies Identity[0] }, text, text),
  ],
};
const basisForm = object({
  protected: { anyOf: [list(identity), { type: "null" }] },
  cases: list(object({ caseId: text, versionId: text, resultId: text })),
  required: list(text),
  blocked: list({ type: ["string", "null"] }),
});

interface StoredBasis {
  /** No evidence has a field of this name, so none can be read as this nor this as any. */
  readonly review: typeof formVersion;
  readonly basis: ReviewBasis;
  /** Of the basis and the columns. It detects accidental change and authenticates nothing. */
  readonly checksum: string;
}

const hasForm = new Ajv2020().compile<StoredBasis>(
  object({ review: { const: formVersion }, basis: basisForm, checksum: text }),
);

function checksumOf(bound: Bound, basis: ReviewBasis) {
  const { id, operation, actor, installationId, restoreEpoch, liveId, targetId } = bound;
  const { snapshotId, settingsId, contextId, draftSeq, caseIds, expiresAt, validationId } = bound;
  const columns = [
    ...[id, operation, actor, installationId, restoreEpoch, liveId, targetId],
    ...[snapshotId, settingsId, contextId, draftSeq === null ? null : String(draftSeq)],
    ...[caseIds, expiresAt, validationId],
  ];
  return createHash("sha256")
    .update(JSON.stringify(["quasit review basis", columns, basis]))
    .digest("hex");
}

const unreadable = () => new QuasitError(codes.internal, "The basis of a review cannot be read");

/** The UTF-8 of JSON text. Encode it before a decision. Throws with the code `limit` for a basis that is too large. */
export function encodeBasis(bound: Bound, basis: ReviewBasis): Uint8Array {
  const stored = { review: formVersion, basis, checksum: checksumOf(bound, basis) };
  if (!hasForm(stored)) {
    throw unreadable();
  }
  const bytes = Buffer.from(JSON.stringify(stored));
  if (bytes.length > maxBasisBytes) {
    throw new QuasitError(codes.limit, "The basis of a review cannot be stored in its length");
  }
  return bytes;
}

function readBasis(review: Bound, bytes: Uint8Array): ReviewBasis | undefined {
  const stored: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  return hasForm(stored) && stored.checksum === checksumOf(review, stored.basis) ? stored.basis : undefined;
}

/** The basis of a finished review, or nothing for one that is not. Throws for bytes that are not of this very row. */
export function decodeBasis({ finished, ...review }: StoredReview): ReviewBasis | undefined {
  if (!finished) {
    return undefined;
  }
  let basis;
  try {
    basis = readBasis({ ...review, validationId: finished.validationId }, finished.basis);
  } catch {
    // Its own error quotes what is stored.
  }
  if (!basis) {
    throw unreadable();
  }
  return basis;
}

/** The review as it is held against what is so. All its proofs are of its one candidate, in its one context. */
export function reviewOf(stored: Omit<StoredReview, "finished" | "now">, basis: ReviewBasis): Review {
  const subject = { candidate: stored.snapshotId, context: stored.contextId };
  const proofs = (ids: readonly string[]) => ids.map(id => ({ ...subject, id }));
  const common = {
    ...subject,
    ...{ actor: stored.actor, installation: stored.installationId, restoreEpoch: stored.restoreEpoch },
    ...{ live: stored.liveId, target: stored.targetId, expiresAt: stored.expiresAt },
    validation: { ...subject, complete: true },
    ...{ requiredCases: stored.caseIds, caseProofs: proofs(basis.cases.map(({ caseId }) => caseId)) },
    ...{ requiredAcknowledgements: basis.required, acknowledgements: proofs(stored.acknowledged) },
  };
  if (stored.operation === "rollback") {
    return { ...common, operation: stored.operation };
  }
  if (stored.draftSeq === null || basis.protected === null) {
    throw unreadable();
  }
  const { operation, draftSeq: capturedSequence } = stored;
  return { ...common, operation, capturedSequence, protectedIdentities: basis.protected };
}
