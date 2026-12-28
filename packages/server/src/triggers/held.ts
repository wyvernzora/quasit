import { codes } from "@quasit/core";

import type { PollOutcome } from "../server/metrics.js";

import { type Launched, named, type TickContext } from "./run.js";
import type { PolledTrigger } from "./server-trigger.js";

/**
 * What a tick did: started a run or had it refused, polled no items, failed with the source's code, could not read or
 * write the trigger store (`unavailable`), or was cancelled.
 */
export type Ticked = Launched | { failed: string } | "empty" | "unavailable" | "cancelled";

const counted = (ticked: Ticked): PollOutcome =>
  ticked === "unavailable" ? "failed" : typeof ticked === "string" ? ticked : "failed" in ticked ? "failed" : "items";

function tickSettled(
  ticked: Promise<Ticked>,
  held: { settled: Promise<void> },
  state: { polling: boolean },
  count: (outcome: Ticked) => void,
) {
  return ticked
    .then(count)
    .then(() => held.settled)
    .finally(() => {
      state.polling = false;
    });
}

/**
 * The two ways one polled trigger ticks, the timer's and a request's, behind the one guard that keeps the trigger from
 * overlapping itself: no tick starts while another is in flight, or, unless the trigger allows overlap, while a run it
 * started is `active`. `tick` does the work, and rejects only when the trigger store fails; it leaves in `held.settled`
 * what the trigger must still wait for.
 */
export function heldTicks(
  trigger: PolledTrigger,
  { log, track, poll, state: states }: TickContext,
  active: () => boolean,
  tick: (held: { settled: Promise<void> }) => Promise<Ticked>,
) {
  const { id } = trigger;
  const state = states(id);
  /** Why a tick cannot start now, if it cannot. */
  const busy = () => (state.polling ? "polling" : !trigger.overlap && active() ? "running" : undefined);
  /** Start a tick. Resolves with what it did as soon as that is known, and never rejects. */
  function begin() {
    state.polling = true;
    const held = { settled: Promise.resolve() };
    // A store that fails ends the tick like a failed poll, and the run it would have preceded never starts.
    const ticked = tick(held).catch((): Ticked => {
      log({ level: "error", msg: "poll failed", ...named(trigger), error: codes.internal });
      return codes.unavailable;
    });
    // The outcome is counted when it is known, and the poll holds the trigger until the source's execution has stopped.
    track(
      tickSettled(ticked, held, state, outcome => {
        poll(id, counted(outcome));
      }),
    );
    return ticked;
  }
  return {
    /** The timer's tick, which logs and counts a skip. */
    timer: () => {
      const reason = busy();
      if (!reason) {
        void begin();
        return;
      }
      log({ level: "info", msg: "tick skipped", ...named(trigger), reason });
      poll(id, `skipped_${reason}`);
    },
    /** A tick asked for, which is refused as `running`, with no line, when the timer's would be skipped. */
    request: () => (busy() ? ("running" as const) : begin()),
  };
}
