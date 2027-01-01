/** What a review is of, settled once and for all when it is opened. */
export interface ReviewSelection {
  readonly id: string;
  /** The cause of the activation that may come of it. */
  readonly operation: "publication" | "rollback";
  readonly actor: string;
  readonly installationId: string;
  /** Decimal text, as the heads of the workspace have it. */
  readonly restoreEpoch: string;
  /** The activation that was live. */
  readonly liveId: string;
  /** The activation to go back to, or null for a publication. */
  readonly targetId: string | null;
  /** The candidate, and the settings that were live beside it. */
  readonly snapshotId: string;
  readonly settingsId: string;
  readonly contextId: string;
  /** The sequence of the draft that the candidate is. Null for a rollback, which the draft does not concern. */
  readonly draftSeq: bigint | null;
  /** The cases that have to pass. */
  readonly caseIds: readonly string[];
}

/** A review as its row has it. */
export interface StoredReview extends ReviewSelection {
  /** In epoch milliseconds of the database's clock. */
  readonly expiresAt: number;
  /** What the clock said when the row was read. */
  readonly now: number;
  /**
   * The evidence of a check of the candidate that found nothing wrong. Null before the first one. Until the review is
   * finished it may no longer hold, and is then replaced.
   */
  readonly validationId: string | null;
  /** What it was finished with. Null until then. */
  readonly finished: { readonly validationId: string; readonly basis: Uint8Array } | null;
  /** What the actor accepted of what the basis requires. */
  readonly acknowledged: readonly string[];
  /** The activation that came of it, after which nothing else can. Null until then. */
  readonly activationId: string | null;
}
