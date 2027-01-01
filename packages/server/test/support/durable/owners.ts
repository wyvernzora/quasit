import type { PollOwner, Reservation } from "../../../dist/durable/changes/owner.js";

import { gate } from "./library.ts";
import type { Send } from "./local-writes.ts";

/** The decision of a poll that a timer began. */
export const decisionOf = (id: string) => ({
  ...{ id, generation: "7", reservation: "reserved", origin: "timer" as const, timer: "hourly" },
  ...{ action: "poll", binding: "bound", cursor: "at 3" },
});

export const pollOf = (decision: Reservation["decision"]): PollOwner => ({ kind: "poll", ...decision });

/** What the library does to a run that is cancelled. */
export const cancel = "UPDATE dbos.workflow_status SET owner_xid = NULL, status = 'CANCELLED' WHERE workflow_uuid = $1";

/** Holds each commit until it is opened. */
export function holdingCommits() {
  const held = gate();
  const send: Send = async (text, query) => {
    if (text === "COMMIT") {
      await held.pass();
    }
    return query();
  };
  return { ...held, send };
}
