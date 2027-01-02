import type { Json } from "@quasit/core";

export const evidenceFields = [
  "automationId",
  "sourceId",
  "account",
  "destination",
  "sourceClosureDigest",
  "format",
  "contract",
  "settingsDigest",
] as const;

type EvidenceField = (typeof evidenceFields)[number];

/**
 * What identifies the upstream stream a cursor belongs to, as opaque strings that are only compared. The closure digest
 * covers every helper, binding and grant the source reaches, and nothing of the target's. `account` is the identity the
 * credential was verified to act as, so rotating the credential of one account changes nothing here. A field the caller
 * could not prove is undefined.
 */
export type StreamEvidence = Readonly<Record<EvidenceField, string | undefined>>;

export interface Progress {
  readonly stream: StreamEvidence;
  /** Goes up with each change of the progress, so that a choice made about an earlier state is refused. */
  readonly revision: bigint;
  /** Absent until a source returned one. A source may return null, which is a cursor. */
  readonly cursor?: Json;
}

export type Reuse =
  | { readonly kind: "bind" | "reuse"; readonly progress: Progress }
  | { readonly kind: "unproven"; readonly missing: readonly EvidenceField[] }
  | { readonly kind: "changed"; readonly changed: readonly EvidenceField[]; readonly requires: "clear" | "choice" };

/** Fields whose change means another stream, whose cursor no attestation can carry over. */
const streamFields: ReadonlySet<EvidenceField> = new Set(["automationId", "sourceId", "account", "destination"]);

export function missingEvidence(stream: StreamEvidence) {
  // An empty string proves as little as an absent one.
  return evidenceFields.filter(field => !stream[field]);
}

function changedEvidence(before: StreamEvidence, after: StreamEvidence) {
  return evidenceFields.filter(field => before[field] !== after[field]);
}

export function sameEvidence(before: StreamEvidence, after: StreamEvidence) {
  return changedEvidence(before, after).length === 0;
}

/**
 * Whether a poll of the current stream may use the saved progress. Where no cursor was ever returned there is nothing
 * that a changed source could misread, so that is bound anew. A cursor that is null is one that was returned.
 */
export function reuseProgress(saved: Progress | undefined, current: StreamEvidence): Reuse {
  const unproven = new Set([...missingEvidence(current), ...(saved ? missingEvidence(saved.stream) : [])]);
  if (unproven.size > 0) {
    return { kind: "unproven", missing: [...unproven] };
  }
  if (!saved) {
    return { kind: "bind", progress: { stream: current, revision: 0n } };
  }
  const changed = changedEvidence(saved.stream, current);
  if (changed.length === 0) {
    return { kind: "reuse", progress: saved };
  }
  if (saved.cursor === undefined) {
    return { kind: "bind", progress: { stream: current, revision: saved.revision + 1n } };
  }
  const requires = changed.some(field => streamFields.has(field)) ? "clear" : "choice";
  return { kind: "changed", changed, requires };
}
