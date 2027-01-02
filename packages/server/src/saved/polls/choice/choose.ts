import type { CursorChoiceRequest } from "@quasit/api/internal";
import { codes, QuasitError } from "@quasit/core";

import { chooseCursor, type CursorChange } from "../../../store/polls/choose.js";
import type { Present } from "../../../store/polls/live.js";
import type { Queryable } from "../../../store/queryable.js";
import type { WorkspaceHeads } from "../../../store/saved/draft/heads.js";
import { finishCommand, startCommand } from "../../../store/saved/receipts/store.js";
import type { Confirmation } from "../../../triggers/progress/choice.js";
import { lookUp, type Reviewing } from "../../review/reviewing.js";
import type { Admitting } from "../../start/start.js";
import { polledAutomation } from "../polled.js";

import type { CursorCommand } from "./command.js";
import { type CursorOutcome, encodeResult, resultOf, settledOutcome } from "./outcome.js";

export interface Choosing extends Pick<Reviewing, "decide" | "receiptKey"> {
  /** Whether the principal may choose, by what `session` reads in its transaction. */
  readonly mayChoose: (session: Queryable, principal: string) => Promise<boolean>;
  /** What tells how the source is now. */
  readonly starting: Admitting;
}

/** Of somebody who was found to have the right to choose. */
function confirmationOf({ choice, observed: shown, attestedCompatible = false }: CursorChoiceRequest): Confirmation {
  const observed = {
    ...shown,
    actionGeneration: BigInt(shown.actionGeneration),
    cursorRevision: BigInt(shown.cursorRevision),
  };
  return choice === "clear" ? { choice, observed } : { choice, observed, authorized: true, attestedCompatible };
}

type Reason = Extract<CursorChange, { readonly kind: "refused" }>["reason"];

function refused(reason: Reason, requestId: string, heads: WorkspaceHeads): CursorOutcome {
  if (reason === "stale") {
    return { state: "conflict", requestId, heads };
  }
  return { state: "refused", requestId, reason: reason === "clear required" ? "clear_required" : reason };
}

/** How the source is now, which is read ahead of the decision. */
interface Source {
  /** Rejects if it could not be read. */
  readonly ahead: Promise<unknown>;
  readonly present: Present;
}

async function choose(
  session: Queryable,
  { receiptKey, mayChoose }: Choosing,
  command: CursorCommand,
  { ahead, present }: Source,
): Promise<CursorOutcome> {
  const { request, automationId } = command;
  const { requestId, choice } = request;
  const found = await lookUp(session, { receiptKey, mayPublish: mayChoose }, command);
  if (found.status !== "unseen") {
    return settledOutcome(requestId, found);
  }
  // To read it here, after that failed, would keep everybody else from deciding for as long.
  await ahead;
  const { heads, receipt } = found;
  const change = await chooseCursor(session, { automationId, confirmation: confirmationOf(request) }, present);
  if (change.kind === "refused") {
    return refused(change.reason, requestId, heads);
  }
  const started = await startCommand(session, receiptKey, receipt);
  if (started.status !== "started") {
    // Its window closed since it was looked up. The cursor is written by now, so only to throw leaves it as it was.
    throw new QuasitError(codes.unavailable, "The time of the request was over before the choice was stored");
  }
  const result = resultOf(choice, change);
  await finishCommand(session, receipt, encodeResult(result));
  return { state: "completed", requestId, result, heads };
}

/** Keep or clear the cursor of a source that changed, in one decision with the receipt of the request. */
export async function decideCursor(choosing: Choosing, command: CursorCommand): Promise<CursorOutcome> {
  const automation = polledAutomation(choosing.starting, command.automationId);
  const source = { ahead: automation.ahead(), present: automation.present };
  // A retry is answered from its receipt also if this fails, which only the decision can tell.
  await source.ahead.catch(() => undefined);
  return choosing.decide(({ db }) => choose(db, choosing, command, source));
}
