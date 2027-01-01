import { lookUp, type Reviewing } from "../../saved/review/reviewing.js";
import { readNotice, storeDecision } from "../../store/notices/decided.js";
import type { FailureKey } from "../../store/notices/events.js";
import type { Queryable } from "../../store/queryable.js";
import { finishCommand, startCommand } from "../../store/saved/receipts/store.js";

import type { DismissalCommand } from "./dismissal/command.js";
import { type DismissalOutcome, encodeResult, resultOf, settledOutcome } from "./dismissal/outcome.js";

export interface Dismissing extends Pick<Reviewing, "decide" | "receiptKey"> {
  /** Whether this operator may change what is live now. */
  readonly mayOperate: (session: Queryable, actor: string) => Promise<boolean>;
  /** Whether they may see this run, as `SavedServices` has it. */
  readonly mayReadRun: (session: Queryable, actor: string, runId: string) => Promise<boolean>;
}

/** What is stored of the failure, unless it is of a run that the actor may not see. */
async function seenNotice(session: Queryable, { mayReadRun }: Dismissing, actor: string, failure: FailureKey) {
  const isHidden = failure.kind === "run" && !(await mayReadRun(session, actor, failure.subject));
  return isHidden ? undefined : readNotice(session, failure);
}

async function dismiss(
  session: Queryable,
  dismissing: Dismissing,
  command: DismissalCommand,
): Promise<DismissalOutcome> {
  const { receiptKey, mayOperate: mayPublish } = dismissing;
  const { requestId, failure, reason } = command.request;
  const found = await lookUp(session, { receiptKey, mayPublish }, command);
  if (found.status !== "unseen") {
    return settledOutcome(requestId, found);
  }
  const { heads, receipt } = found;
  const { principal: actor } = receipt;
  const stored = await seenNotice(session, dismissing, actor, failure);
  if (!stored) {
    return { state: "refused", requestId, reason: "unknown" };
  }
  const started = await startCommand(session, receiptKey, receipt);
  if (started.status !== "started") {
    return settledOutcome(requestId, { ...started, heads });
  }
  const decision =
    stored.decision ?? (await storeDecision(session, failure, { disposition: "dismissed", actor, reason }));
  const result = resultOf(decision);
  await finishCommand(session, receipt, encodeResult(result));
  return { state: "completed", requestId, result, heads };
}

/**
 * Decide that nobody is told of a pending failure, in one decision with the receipt. It is as final as any other
 * decision of a notice and never takes one's place: if there is one, that is the result.
 */
export const dismissNotice = (dismissing: Dismissing, command: DismissalCommand): Promise<DismissalOutcome> =>
  dismissing.decide(({ db }) => dismiss(db, dismissing, command));
