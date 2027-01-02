import { reservePoll, type Reserving } from "../../store/polls/reserve.js";
import type { SaveRejection } from "../save/outcome.js";

import type { AskedPoll, PollHost, Reserved } from "./poll.js";
import type { PolledAutomation } from "./polled.js";

const stopped = { state: "refused", reason: "stopped" } as const;

/** What comes of a reservation. A command can also be rejected itself, whatever there is to poll. */
export type Reservation =
  Reserving | { readonly state: "rejected"; readonly reason: Exclude<SaveRejection, "installation" | "restoreEpoch"> };

/** Why a call begins nothing. */
export type Unreserved = Exclude<Reservation, { state: "reserved" }> | typeof stopped;

/** An `UnknownCommitError` comes out as it is: the lock is lost with it, so the next server lets go of what arrived. */
export async function reserve(
  host: PollHost,
  asked: AskedPoll,
  automation: PolledAutomation,
  stopping: AbortSignal,
): Promise<Unreserved | Reserved> {
  const { reserve: reserveIn = reservePoll } = asked;
  await automation.ahead();
  return host.transact(async ({ db }) => {
    if (stopping.aborted) {
      return stopped;
    }
    const reserving = await reserveIn(db, asked, automation.presentOpen);
    if (reserving.state !== "reserved") {
      return reserving;
    }
    const { owner, cursor } = reserving;
    return { owner, source: automation.source(), ...(cursor !== undefined && { cursor }) };
  });
}
