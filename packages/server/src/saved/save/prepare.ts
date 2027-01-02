import type { Identity } from "../changes/protected.js";
import type { SaveCommand } from "../commands/accept.js";
import type { Digest } from "../identity/ids.js";
import type { LabelChange } from "../labels/labels.js";

import { takenCaseName } from "./collisions.js";
import { snapshotIdOf } from "./derived-id.js";
import { applyEdits } from "./edits.js";
import { editedIdentities, guardedIdentities } from "./guards.js";
import { membershipDigest } from "./membership.js";
import type { Heads, Observed } from "./observed.js";
import { failedPrecondition, type FailedPrecondition } from "./preconditions.js";
import { ProposedDraft } from "./proposed.js";
import { labelChanges, takenLabel } from "./taken-labels.js";
import { type Versions, versionsOf } from "./versions.js";

/** A whole draft that is ready to be stored, if by then `base` and `contextId` still are what they were. */
export interface PreparedSave extends Versions {
  readonly state: "prepared";
  readonly base: Heads;
  readonly contextId: string;
  /** Of the new snapshot, whose members are all of `members`. */
  readonly draftId: string;
  readonly membershipDigest: Digest;
  /** What the command calls things, whether or not it makes another draft. */
  readonly labels: readonly LabelChange[];
  /** Whether this makes another draft: of other members than before, or of the same ones if their text was edited. */
  readonly isChanged: boolean;
  /**
   * What was edited, also to what it is. That counts as a change, so that an earlier save with other text that comes
   * late is not taken any more.
   */
  readonly edited: readonly Identity[];
  /** What no save after the `draftSeq` of the request may have touched, nor put back as it was. */
  readonly guarded: readonly Identity[];
}

export type SavePreparation =
  PreparedSave | { readonly state: "conflict"; readonly requestId: string; readonly failed: FailedPrecondition };

/**
 * What a command makes of the draft that was observed. It stores nothing and changes neither, and the same two give the
 * same result. So after another save the command can be prepared again, held to what its author saw the first time.
 * Whoever stores the result asks for a receipt before believing a conflict, and holds `guarded` to the sequences of the
 * last changes. Throws a `QuasitError` for a set that no draft can be.
 */
export function prepareSave(command: SaveCommand, observed: Observed): SavePreparation {
  const { request } = command;
  const { heads, draft: before, live, context, automationSets } = observed;
  const proposed = new ProposedDraft(observed);
  const relabelled = { before: observed.labels, after: proposed.labels };
  const failed =
    failedPrecondition(request, observed) ??
    applyEdits({ draft: proposed, live, command }) ??
    takenCaseName(proposed, before) ??
    takenLabel({ ...relabelled, taskIds: proposed.taskIdsWith(live), automationSets });
  if (failed) {
    return { state: "conflict", requestId: request.requestId, failed };
  }
  const versions = versionsOf(proposed, observed, command.idSeed);
  const { members } = versions;
  const digest = membershipDigest(members);
  const edited = editedIdentities(request);
  return {
    ...versions,
    state: "prepared",
    base: heads,
    contextId: context.contextId,
    draftId: snapshotIdOf(command.idSeed, digest),
    membershipDigest: digest,
    labels: labelChanges(relabelled),
    isChanged: edited.length > 0 || digest !== membershipDigest(before),
    edited,
    guarded: guardedIdentities({ request, before, after: members }),
  };
}
