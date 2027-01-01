import { codes, QuasitError } from "@quasit/core";

import type { Transaction } from "../../durable/admission/transaction.js";
import type { SafeCode } from "../../durable/safe-failure.js";
import type { Queryable } from "../../store/queryable.js";
import type { Availability } from "../../triggers/progress/outcome.js";

import { admitStart, hindranceOf } from "./admit.js";
import type { Admitting, Preparing } from "./start.js";

/** What the run is given is at fault, and not what is live. */
const ofInput: ReadonlySet<string> = new Set(["input_refused", "unrecordable"]);

const errorOf = ({ refusals }: Extract<Preparing, { state: "refused" }>): SafeCode =>
  refusals.some(({ code }) => ofInput.has(code)) ? codes.invalid : codes.unavailable;

/**
 * A prepared run as the stores of polls and of schedules take one, in the transaction that decides about it. They
 * decide whether something occupies the workflow. Until `waitUntil`, in epoch milliseconds, a run that what is live has
 * left behind is worth to be prepared again.
 */
export function slotOf({ enqueue }: Transaction, admitting: Admitting, prepared: Preparing, waitUntil: number) {
  const closed: Availability = { kind: "closed", waitUntil };
  return {
    async available(session: Queryable, activationId: string): Promise<Availability> {
      if (prepared.state === "refused") {
        return prepared.activationId === activationId ? { kind: "refused", error: errorOf(prepared) } : closed;
      }
      return (await hindranceOf(session, admitting, prepared.run)) ? closed : { kind: "open" };
    },
    /** Rejects unless the run is queued, which rolls back what was decided. */
    async enqueue(session: Queryable) {
      const state =
        prepared.state === "ready"
          ? (await admitStart({ db: session, enqueue }, admitting, prepared.run)).state
          : prepared.state;
      if (state !== "admitted") {
        throw new QuasitError(codes.unavailable, "The run that was decided on cannot be queued");
      }
    },
  };
}
