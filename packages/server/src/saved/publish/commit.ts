import { isDeepStrictEqual } from "node:util";

import type { Queryable } from "../../store/queryable.js";
import { selectCode } from "../../store/saved/draft/heads.js";
import { lockGenerations, type AutomationMove } from "../../store/saved/operations/generations.js";
import { heldSecrets } from "../../store/saved/operations/live.js";
import { appendReviewed } from "../../store/saved/operations/write.js";
import { finishCommand, startCommand } from "../../store/saved/receipts/store.js";

import type { PublicationCommand } from "./command.js";
import { encodePublication, type PublicationResult } from "./result.js";
import {
  type PublicationOutcome,
  type Publishing,
  type ReadBasis,
  type ReadySelection,
  selectReviewed,
  settledOutcome,
} from "./select.js";

/** What was found out before the decision that makes the reviewed code live, and the number and the ID it is to have. */
export interface ReadyPublication {
  readonly read: ReadBasis;
  readonly moves: readonly AutomationMove[];
  /** The names of the secrets that there were when the automations were judged. */
  readonly held: readonly string[];
  readonly seq: bigint;
  readonly activationId: string;
}

function resultOf({ heads, review, read }: ReadySelection, { seq, activationId }: ReadyPublication): PublicationResult {
  const { id: reviewId, operation, snapshotId, settingsId } = review;
  return {
    ...{ operation, reviewId, activationId, activation: String(seq), predecessorId: heads.liveId },
    // Of the check that finished the review, whatever was checked since.
    ...{ snapshotId, settingsId, validationId: read.proof.evidence.subject.attemptId },
    // The time at which the review was found not to have expired, so that nothing is live by one that had.
    ...{ codeSeq: String(heads.codeSeq + 1n), activatedAt: review.now },
  };
}

/**
 * Make the reviewed code live in one transaction that holds the workspace and then the counters of automations. The
 * judgement of the automations is not made again. It rests on the two snapshots and the settings, which never change,
 * on which activation is live and on the context, which `selectReviewed` compares, and on which secrets there are. Once
 * the receipt is written, whatever fails has to reject, so that all is rolled back with it.
 */
export async function commitReviewed(
  session: Queryable,
  publishing: Publishing,
  command: PublicationCommand,
  ready: ReadyPublication,
): Promise<PublicationOutcome> {
  const selection = await selectReviewed(session, publishing, command, ready.read);
  if (selection.state !== "ready") {
    return selection;
  }
  const { requestId, message } = command.request;
  const { heads, receipt } = selection;
  if (!isDeepStrictEqual(await heldSecrets(session), ready.held)) {
    return { state: "conflict", requestId, reason: "context", heads };
  }
  const generations = await lockGenerations(session, { automations: ready.moves, authorities: [], secrets: [] });
  const result = resultOf(selection, ready);
  const started = await startCommand(session, publishing.receiptKey, receipt);
  if (started.status !== "started") {
    return settledOutcome(requestId, { ...started, heads });
  }
  const { operation: cause, activatedAt } = result;
  await appendReviewed(session, { ...result, cause, seq: ready.seq, actor: receipt.principal, message });
  await generations.advance(activatedAt);
  const headsAfter = await selectCode(session, ready.activationId);
  await finishCommand(session, receipt, encodePublication(result));
  return { state: "completed", requestId, result, heads: headsAfter };
}
