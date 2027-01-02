import { randomUUID } from "node:crypto";

import { codes, QuasitError } from "@quasit/core";

import { reservePoll } from "../../../store/polls/reserve.js";
import type { Queryable } from "../../../store/queryable.js";
import { type Command, finishCommand, startCommand } from "../../../store/saved/receipts/store.js";
import { lookUp } from "../../review/reviewing.js";
import type { Requesting } from "../../start/request.js";
import type { AskedPoll } from "../poll.js";
import type { Unreserved } from "../reserve.js";
import type { Polls } from "../timed.js";

import type { PollCommand } from "./accept.js";
import { encodePollResult, recordedPoll } from "./result.js";

/** What a request to poll is carried out with. Whoever may start the automation may have it polled. */
export interface PollRequesting extends Pick<Requesting, "transact" | "receiptKey" | "mayStart"> {
  readonly polls: Pick<Polls, "poll">;
}

async function storeReceipt(session: Queryable, receiptKey: Uint8Array, receipt: Command, decisionId: string) {
  const { status } = await startCommand(session, receiptKey, receipt);
  if (status !== "started") {
    throw new QuasitError(codes.unavailable, "The window of the request closed as its poll was reserved");
  }
  await finishCommand(session, receipt, encodePollResult(decisionId));
}

/** What the receipts say of the command, or the receipt to store if it can be carried out. It locks the workspace. */
async function askReceipts(session: Queryable, { receiptKey, mayStart }: PollRequesting, command: PollCommand) {
  const start = { kind: "automation", automationId: command.automationId } as const;
  const found = await lookUp(session, { receiptKey, mayPublish: (...asked) => mayStart(...asked, start) }, command);
  switch (found.status) {
    case "unseen":
      return { state: found.status, receipt: found.receipt } as const;
    case "pending":
    case "finished":
      return { state: "recorded", poll: await recordedPoll(session, found) } as const;
    default:
      return { state: "rejected", reason: found.status } as const;
  }
}

/** Reserve the poll in one transaction with the receipt of its command, unless the command is decided already. */
const reserveBy =
  (requesting: PollRequesting, command: PollCommand): NonNullable<AskedPoll["reserve"]> =>
  async (session, request, present) => {
    const asked = await askReceipts(session, requesting, command);
    return asked.state === "unseen"
      ? reservePoll(session, request, present, () =>
          storeReceipt(session, requesting.receiptKey, asked.receipt, request.decisionId),
        )
      : asked;
  };

/**
 * Begin a poll for somebody who asks, once however often the request is sent, and answer as soon as it is reserved or
 * why it is not. Nothing of a refusal is kept.
 *
 * An `UnknownCommitError` comes out as it is, and the lock is lost with it. The next server answers the same request by
 * the poll, if that was reserved, and else begins it.
 */
export async function requestPoll(requesting: PollRequesting, command: PollCommand): Promise<Unreserved> {
  // What is live may not be readable any more, which a request that was carried out does not need.
  const earlier = await requesting.transact(({ db }) => askReceipts(db, requesting, command));
  if (earlier.state !== "unseen") {
    return earlier;
  }
  const { automationId, origin, request, receipt } = command;
  const decisionId = randomUUID();
  const { begun } = requesting.polls.poll({
    ...{ decisionId, automationId, origin, actor: receipt.principal },
    actionGeneration: BigInt(request.actionGeneration),
    reserve: reserveBy(requesting, command),
  });
  return (await begun) ?? { state: "recorded", poll: { id: decisionId, automationId, disposition: "running" } };
}
