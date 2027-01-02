import { setTimeout as sleep } from "node:timers/promises";

import { readHeads } from "../../store/saved/draft/heads.js";
import { databaseNow } from "../../store/saved/operations/live.js";
import { decideSlot, type SlotDeciding } from "../../store/schedules/decide.js";
import { type ScheduledSlot, scheduledRunId } from "../../store/schedules/slot.js";
import type { LogEntry } from "../../server/log-sink.js";
import { isTimely } from "../../triggers/occurrences.js";
import { areOpen } from "../start/admit.js";
import { prepareStart } from "../start/prepare.js";
import type { Requesting } from "../start/request.js";
import { slotOf } from "../start/slot.js";
import type { Admitting, PreparedStart, Preparing } from "../start/start.js";
import { againMs } from "../timers/live.js";

import type { ReadSchedules } from "./live.js";

/** What slots are decided with. */
export interface Scheduling extends Admitting, Pick<Requesting, "transact"> {
  readonly log: (entry: LogEntry) => void;
  /** Called after a slot whose run was refused. */
  readonly onFailure?: () => void;
}

export interface Settling extends Scheduling {
  readonly schedulesOf: ReadSchedules;
  /** Does the work once there is a place for it, which bounds how many runs are prepared at once. */
  readonly inPlace: <T>(work: () => Promise<T>) => Promise<T>;
  readonly stopping: AbortSignal;
}

/** What came of asking for a slot. */
interface Asked {
  readonly deciding: SlotDeciding;
  /** What a run that was prepared for it goes by. */
  readonly needs?: Pick<PreparedStart, "activationId" | "gates">;
}

const undecided: Asked = { deciding: { state: "pending" } };
/** As if it were from before what is live, so the slot waits and its run is prepared again. */
const unprepared: Preparing = { state: "refused", activationId: "", refusals: [] };

/** Prepare the run of the slot and have the slot decided, by what is live once it has the locks. */
async function ask(settling: Settling, slot: ScheduledSlot): Promise<Asked> {
  const { stopping, transact, schedulesOf } = settling;
  stopping.throwIfAborted();
  const { automationId, at } = slot;
  const start = { kind: "schedule", automationId, at } as const;
  // Also of a run that cannot be prepared the decision tells whether its slot is decided or too old by now.
  const prepared = await prepareStart(settling, scheduledRunId(slot), start).catch(() => unprepared);
  const deciding = await transact(async transaction => {
    // It may have waited for the decisions of others.
    stopping.throwIfAborted();
    return decideSlot(transaction.db, slot, {
      present: async (session, { activationId }) => (await schedulesOf(session, activationId)).get(automationId),
      ...slotOf(transaction, settling, prepared, Infinity),
    });
  });
  if (prepared.state === "refused") {
    return { deciding };
  }
  const { activationId, gates } = prepared.run;
  return { deciding, needs: { activationId, gates } };
}

/** Whether to ask again would only cost another preparation, since what the run needs is still being installed. */
async function isInstalling(settling: Settling, { at }: ScheduledSlot, { needs }: Asked) {
  const { gates, reads, stopping } = settling;
  if (stopping.aborted || !needs || areOpen(settling, needs) || needs.gates.some(gates.isAbsent)) {
    return false;
  }
  return (await readHeads(reads)).liveId === needs.activationId && isTimely(at, await databaseNow(reads));
}

/** What the log is told of a slot. Nothing of one that is no longer for its timer to decide. */
function lineOf({ automationId, at }: ScheduledSlot, deciding: SlotDeciding): LogEntry | undefined {
  const named = { automation: automationId, at: new Date(at).toISOString() };
  const skipped = (level: string, reason: string) => ({ level, msg: "tick skipped", ...named, reason });
  if (deciding.state !== "decided") {
    return deciding.state === "refused" && deciding.reason === "untimely" ? skipped("error", "late") : undefined;
  }
  const { disposition, reason = "", runId = "" } = deciding.decision;
  switch (disposition) {
    case "admitted":
      return { level: "info", msg: "run started", ...named, runId };
    case "busy":
      return skipped("info", "busy");
    case "refused":
      return { level: "error", msg: "run refused", ...named, error: reason };
  }
}

/**
 * Ask for the slot until it is decided, no longer for its timer to decide, or too old. Whatever fails decides nothing,
 * and after a commit that nobody knows the end of the same slot is answered as it was decided. Never rejects.
 */
export async function settleSlot(settling: Settling, slot: ScheduledSlot) {
  const { stopping, inPlace, log, onFailure } = settling;
  let asked = undecided;
  while (asked.deciding.state === "pending" && !stopping.aborted) {
    asked = await inPlace(() => ask(settling, slot)).catch(() => undecided);
    if (asked.deciding.state === "pending") {
      do {
        await sleep(againMs, undefined, { signal: stopping }).catch(() => undefined);
      } while (await isInstalling(settling, slot, asked).catch(() => false));
    }
  }
  const { deciding } = asked;
  if (deciding.state === "decided" && deciding.decision.disposition === "refused") {
    onFailure?.();
  }
  const line = lineOf(slot, deciding);
  if (line) {
    log(line);
  }
}
