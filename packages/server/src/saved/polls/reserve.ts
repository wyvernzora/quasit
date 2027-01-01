import { type PollRequest, reservePoll, type Reserving } from "../../store/polls/reserve.js";

import type { PollHost, Reserved } from "./poll.js";
import type { PolledWorkflow } from "./polled.js";

const stopped = { state: "refused", reason: "stopped" } as const;

/** Why a call begins nothing. */
export type Unreserved = Exclude<Reserving, { state: "reserved" }> | typeof stopped;

/** An `UnknownCommitError` comes out as it is: the lock is lost with it, so the next server lets go of what arrived. */
export async function reserve(
  host: PollHost,
  request: PollRequest,
  workflow: PolledWorkflow,
  stopping: AbortSignal,
): Promise<Unreserved | Reserved> {
  await workflow.ahead();
  return host.transact(async ({ db }) => {
    if (stopping.aborted) {
      return stopped;
    }
    const reserving = await reservePoll(db, request, workflow.presentOpen);
    if (reserving.state !== "reserved") {
      return reserving;
    }
    const { owner, cursor } = reserving;
    return { owner, source: workflow.source(), ...(cursor !== undefined && { cursor }) };
  });
}
