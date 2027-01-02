import { createHash } from "node:crypto";

import { codes, QuasitError } from "@quasit/core";

import type { SafeCode } from "../../durable/safe-failure.js";
import { validText } from "../failure.js";

/** A time that the schedule of an automation names, for one timer of it. */
export interface ScheduledSlot {
  readonly automationId: string;
  readonly timerGeneration: bigint;
  /** Epoch milliseconds. */
  readonly at: number;
}

/** What was decided of a slot, by the timer that did. */
export interface SlotDecision extends ScheduledSlot {
  readonly disposition: "admitted" | "busy" | "refused";
  /** Why it was refused. */
  readonly reason?: SafeCode;
  /** The run that it started, which can be gone. */
  readonly runId?: string;
}

/** A fraction would give a slot a second run, and what is not finite would hold a schedule back for good. */
export function validInstant(at: number) {
  if (!Number.isSafeInteger(at)) {
    throw new QuasitError(codes.invalid, "Instant is not in whole milliseconds");
  }
}

export function validSlot({ automationId, at }: ScheduledSlot) {
  validText(automationId);
  validInstant(at);
}

/** The ID of the run that the slot starts, so that its input can be made before the slot is decided. */
export function scheduledRunId(slot: ScheduledSlot) {
  validSlot(slot);
  const { automationId, timerGeneration, at } = slot;
  const identity = JSON.stringify(["quasit scheduled run", automationId, String(timerGeneration), at]);
  return createHash("sha256").update(identity).digest("hex");
}
