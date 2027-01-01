import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

import { type PollStatus, statusOf } from "./attempt.js";
import { lockPoll } from "./locked.js";

const recordStop = "UPDATE quasit_poll_attempt SET stop_requested = true WHERE decision_id = $1";

/**
 * Record that the poll is to stop, which wins against every known end of it that comes later. Answers how the poll
 * stands, or nothing if there is none. One that is decided already stays as it is. A poll whose end is never known is
 * interrupted all the same, and this does not say that anything of it has stopped.
 */
export async function requestStop(session: Queryable, decisionId: string): Promise<PollStatus | undefined> {
  const locked = await lockPoll(session, decisionId);
  if (!locked) {
    return undefined;
  }
  if (locked.attempt.disposition === null) {
    await guarded(session.query(recordStop, [decisionId]));
  }
  return statusOf(locked.attempt);
}
