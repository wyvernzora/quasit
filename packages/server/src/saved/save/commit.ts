import type { Queryable } from "../../store/queryable.js";
import { pendingCheck, requestCheck } from "../../store/saved/draft/check.js";
import { countLabels, selectDraft, type WorkspaceHeads } from "../../store/saved/draft/heads.js";
import { draftStamps, stampChanges, type StampKeys } from "../../store/saved/draft/stamps.js";
import { insertDraft } from "../../store/saved/draft/write.js";
import { giveLabels } from "../../store/saved/labels/store.js";
import { finishCommand, startCommand } from "../../store/saved/receipts/store.js";
import type { SaveCommand } from "../commands/accept.js";

import type { ChangedSince, SaveOutcome } from "./outcome.js";
import type { FailedPrecondition } from "./preconditions.js";
import type { Proposal, ReadySave } from "./proposal.js";
import { isCurrent, receiptCommand, type Saving, select, type Selection, settledOutcome } from "./selection.js";

/**
 * The first thing the edits rest on that was changed after what the author saw. It is held to the sequence of the
 * request and not to that of the draft it was prepared on, which a save in between has moved.
 */
async function changedSince(
  session: Queryable,
  { request }: SaveCommand,
  guards: StampKeys,
): Promise<ChangedSince | undefined> {
  const seen = BigInt(request.draftSeq);
  const { identities, replacement } = await draftStamps(session, guards);
  const stamps = [["whole draft", replacement] as const, ...identities];
  const later = stamps.find(([, sequence]) => sequence > seen);
  return later && { precondition: "unchanged", guard: later[0], expected: request.draftSeq, actual: String(later[1]) };
}

/** Make the prepared draft the draft. Answers the heads and the check after it. */
async function storeDraft(session: Queryable, { prepared, inserts, touched, coverage }: ReadySave) {
  const { draftId, contextId } = prepared;
  await insertDraft(session, inserts);
  const heads = await selectDraft(session, draftId);
  await stampChanges(session, touched, heads.draftSeq);
  const scope = { kind: "save", draft: heads.draftSeq, coverage } as const;
  return { heads, check: await requestCheck(session, { snapshotId: draftId, contextId, scope }) };
}

/** Give the labels of the command. Answers the heads after that. */
async function storeLabels(
  session: Queryable,
  { prepared: { labels } }: ReadySave,
  heads: WorkspaceHeads,
  actor: string,
) {
  if (labels.length === 0) {
    return heads;
  }
  await giveLabels(session, labels, { actor, codeSeq: heads.codeSeq });
  return countLabels(session);
}

/** Once started, whatever fails has to reject, so that the receipt is rolled back with the rest. */
async function carryOut(
  session: Queryable,
  receiptKey: Uint8Array,
  command: SaveCommand,
  { heads, ready }: { readonly heads: WorkspaceHeads; readonly ready: ReadySave },
): Promise<SaveOutcome> {
  const receipt = receiptCommand(command, heads);
  const started = await startCommand(session, receiptKey, receipt);
  if (started.status !== "started") {
    return settledOutcome(receipt, { heads, check: await pendingCheck(session) }, started);
  }
  const { requestId, principal: actor } = receipt;
  const labelled = await storeLabels(session, ready, heads, actor);
  const now = ready.prepared.isChanged
    ? await storeDraft(session, ready)
    : { heads: labelled, check: await pendingCheck(session) };
  await finishCommand(session, receipt, ready.resultBytes);
  return { state: "completed", requestId, actor, result: ready.result, ...now };
}

/**
 * Decide on a proposal in one transaction that holds the workspace. Answers the present selection, and has written
 * nothing, if that is not the one the proposal was made on.
 */
export async function commitSave(
  session: Queryable,
  saving: Saving,
  command: SaveCommand,
  { selected, proposal }: { readonly selected: Selection; readonly proposal: Proposal },
): Promise<Selection | SaveOutcome> {
  const present = await select(session, saving, command);
  if ("state" in present) {
    return present;
  }
  if (!isCurrent(present, selected)) {
    return present;
  }
  if (proposal.state === "failed") {
    throw proposal.error;
  }
  const { heads } = present;
  const conflict = (failed: FailedPrecondition | ChangedSince): SaveOutcome => ({
    state: "conflict",
    requestId: command.receipt.requestId,
    failed,
    heads,
  });
  if (proposal.state === "conflict") {
    return conflict(proposal.failed);
  }
  const changed = await changedSince(session, command, proposal.guards);
  return changed ? conflict(changed) : carryOut(session, saving.receiptKey, command, { heads, ready: proposal });
}
