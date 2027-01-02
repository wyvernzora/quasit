import type { SaveCommand } from "../commands/accept.js";
import type { Edit } from "../commands/request.js";

import type { SavedMembers } from "./membership.js";
import type { FailedPrecondition } from "./preconditions.js";
import type { ProposedDraft } from "./proposed.js";

/** What the edits of one request are applied to, in their order. */
export interface Batch {
  readonly draft: ProposedDraft;
  readonly live: SavedMembers;
  readonly command: SaveCommand;
}

export type Handler<Op extends Edit["op"]> = (
  edit: Extract<Edit, { op: Op }>,
  batch: Batch,
  index: number,
) => FailedPrecondition | undefined;
