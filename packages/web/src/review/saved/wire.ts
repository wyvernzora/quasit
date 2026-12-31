/** What is now the Draft, and the activation that is Live. */
export interface Heads {
  readonly draftId: string;
  readonly liveId: string;
}

/** A review as the server keeps it. It is of the one revision in `candidate`, whatever the heads are now. */
export interface SavedReview {
  readonly reviewId: string;
  readonly reviewer: string;
  readonly candidate: {
    readonly snapshotId: string;
    readonly contextId: string;
    /** The activation that the revision was compared with. */
    readonly liveId: string;
  };
  readonly changedTaskIds: readonly string[];
  /** The server's verdict on the candidate. */
  readonly check: { readonly state: string };
  /** Epoch milliseconds. */
  readonly expiresAt: number;
}

/** What the server says of a publication that was sent. A pending one may have happened or not. */
export type PublishReceipt =
  | { readonly state: "pending"; readonly requestId: string }
  | {
      readonly state: "completed";
      readonly requestId: string;
      readonly actor: string;
      readonly result: { readonly reviewId: string; readonly snapshotId: string; readonly liveId: string };
    };
