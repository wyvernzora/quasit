import type { Identity } from "../changes/protected.js";

/** What a review was made for, and what a command is given for. All but the operation are opaque, compared as text. */
export interface Basis {
  /** As the activation that comes of it names its cause. */
  readonly operation: "publication" | "rollback";
  readonly actor: string;
  readonly installation: string;
  readonly restoreEpoch: string;
  /** The activation that is live. */
  readonly live: string;
  /** The activation to go back to, since several can have one snapshot. Null for a publication. */
  readonly target: string | null;
  /** What the candidate was, or would be, validated against: the operations, connections and settings of that time. */
  readonly context: string;
  /** The snapshot to make live: a saved draft to publish, or a retained one to roll back to. */
  readonly candidate: string;
}

/** The one candidate that something was established for, and against what. */
type Subject = Pick<Basis, "candidate" | "context">;

/** A case that passed, or a warning that the actor accepted. */
export interface Proof extends Subject {
  readonly id: string;
}

interface Evidence extends Basis {
  /** In milliseconds of the database's clock. The review no longer holds at this instant. */
  readonly expiresAt: number;
  readonly validation: Subject & { readonly complete: boolean };
  readonly requiredCases: readonly string[];
  readonly caseProofs: readonly Proof[];
  readonly requiredAcknowledgements: readonly string[];
  readonly acknowledgements: readonly Proof[];
}

export interface PublishReview extends Evidence {
  readonly operation: "publication";
  /** The sequence of the draft when the candidate was taken from it. */
  readonly capturedSequence: bigint;
  /**
   * What `protectedIdentities` found, among it each task that was shown with its inventory of cases, and the owners of
   * the cases that ran.
   */
  readonly protectedIdentities: readonly Identity[];
}

export interface RollbackReview extends Evidence {
  readonly operation: "rollback";
}

export type Review = PublishReview | RollbackReview;

/** The sequence of the last save that touched each thing, also where that save was undone or removed it. */
export interface DraftStamps {
  /** Every protected identity needs one: an untouched thing or a name that nothing ever had is given as zero. */
  readonly identities: readonly (readonly [identity: Identity, sequence: bigint])[];
  /** The last save that replaced the whole draft, zero if none did. */
  readonly replacement: bigint;
}

/** What a command asks for, and what is so when it is carried out. */
export interface Present extends Basis {
  /** In milliseconds of the database's clock. */
  readonly now: number;
  /** Needed to publish. A rollback does not look at the draft. */
  readonly draft?: DraftStamps | undefined;
}

const boundFields = [
  "operation",
  "actor",
  "installation",
  "restoreEpoch",
  "live",
  "target",
  "context",
  "candidate",
] as const;

export type Conflict =
  /** This field of the command or of the present is not the one reviewed. */
  | (typeof boundFields)[number]
  | "expired"
  | "validation"
  | "case proof"
  | "acknowledgement"
  /** The draft's stamps do not cover all that is protected. */
  | "missing stamp"
  | "edited"
  | "replaced";

export type Eligibility =
  /** `candidate` is the snapshot reviewed, which may be older than the draft. */
  { readonly eligible: true; readonly candidate: string } | { readonly eligible: false; readonly reason: Conflict };

const sameSubject = (review: Review, { candidate, context }: Subject) =>
  candidate === review.candidate && context === review.context;

function proven(review: Review, required: readonly string[], proofs: readonly Proof[]) {
  const ids = new Set(proofs.filter(proof => sameSubject(review, proof)).map(({ id }) => id));
  return required.every(id => ids.has(id));
}

/** Whether a save after the captured one touched what the review rests on, whatever the draft holds by now. */
function draftConflict(review: PublishReview, draft?: DraftStamps): Conflict | undefined {
  if (!draft) {
    return "missing stamp";
  }
  if (draft.replacement > review.capturedSequence) {
    return "replaced";
  }
  const rested = new Set(review.protectedIdentities.map(identity => JSON.stringify(identity)));
  const stamps = draft.identities
    .map(([identity, sequence]) => ({ key: JSON.stringify(identity), sequence }))
    .filter(({ key }) => rested.has(key));
  if (new Set(stamps.map(({ key }) => key)).size < rested.size) {
    return "missing stamp";
  }
  return stamps.some(({ sequence }) => sequence > review.capturedSequence) ? "edited" : undefined;
}

function conflict(review: Review, present: Present): Conflict | undefined {
  const changed = boundFields.find(field => review[field] !== present[field]);
  if (changed) {
    return changed;
  }
  // Written so that a time that is not a number counts as expired.
  if (!(present.now < review.expiresAt)) {
    return "expired";
  }
  if (!review.validation.complete || !sameSubject(review, review.validation)) {
    return "validation";
  }
  if (!proven(review, review.requiredCases, review.caseProofs)) {
    return "case proof";
  }
  if (!proven(review, review.requiredAcknowledgements, review.acknowledgements)) {
    return "acknowledgement";
  }
  return review.operation === "publication" ? draftConflict(review, present.draft) : undefined;
}

/**
 * Whether `review` still allows what it was made for. A command that was already carried out has to be recognized
 * before this, since its own effect is a conflict here.
 */
export function reviewEligibility(review: Review, present: Present): Eligibility {
  const reason = conflict(review, present);
  return reason ? { eligible: false, reason } : { eligible: true, candidate: review.candidate };
}
