import type { VersionId } from "../identity/ids.js";
import type { Named } from "../link/members.js";

import type { SavedMembers } from "./membership.js";

export interface Heads {
  /** The snapshot that is the draft, and the activation that is live. */
  readonly draftId: string;
  readonly liveId: string;
  readonly draftSeq: bigint;
  readonly codeSeq: bigint;
}

/** What else the names of tools lead to now, and the context that a check of the result is made in. */
export interface SaveContext {
  readonly contextId: string;
  readonly builtins: readonly Named[];
  readonly connections: readonly Named[];
}

/** One coherent read of the draft and of what is live, on which a command is prepared. */
export interface Observed {
  readonly heads: Heads;
  readonly draft: SavedMembers;
  readonly live: SavedMembers;
  /** The stored bytes of each version that the request lists in `versions` and that the draft has. */
  readonly authored: ReadonlyMap<VersionId, Uint8Array>;
  readonly context: SaveContext;
}
