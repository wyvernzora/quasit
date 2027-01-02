import type { VersionId } from "../identity/ids.js";
import type { Labels } from "../labels/labels.js";

import type { SavedMembers } from "./membership.js";

export interface Heads {
  /** The snapshot that is the draft, and the activation that is live. */
  readonly draftId: string;
  readonly liveId: string;
  readonly draftSeq: bigint;
  readonly codeSeq: bigint;
}

/** The context that a check of the result is made in. */
export interface SaveContext {
  readonly contextId: string;
}

/** One coherent read of the draft and of what is live, on which a command is prepared. */
export interface Observed {
  readonly heads: Heads;
  readonly draft: SavedMembers;
  readonly live: SavedMembers;
  /** The stored bytes of each version that the request lists in `versions` and that the draft has. */
  readonly authored: ReadonlyMap<VersionId, Uint8Array>;
  readonly context: SaveContext;
  readonly labels: Labels;
  /** The sets that the live automations are put in. Only whoever deletes a set needs them. */
  readonly automationSets: readonly (string | null)[];
}
