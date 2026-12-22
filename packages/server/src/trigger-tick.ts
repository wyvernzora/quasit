import { codes } from "@quasit/core";

import type { PollOutcome } from "./server-metrics.js";
import { pollSource } from "./trigger-poll.js";
import { replaced, type TickContext, triggerRuns } from "./trigger-run.js";
import type { PolledTrigger } from "./triggers.js";

/**
 * Return the tick for one trigger. A tick is skipped while the trigger's previous poll is in flight, and, unless the
 * trigger allows overlap, while a run it started is active. Either lasts until its execution has stopped, even after a
 * timeout settled its result. Otherwise it polls with the stored cursor, stores the new state and starts one run of the
 * workflow when the poll returned items.
 */
export function triggerTick(trigger: PolledTrigger, context: TickContext) {
  const { id } = trigger;
  const { engine, store, log, track, signal, notifier, poll } = context;
  const runs = triggerRuns(id, trigger.workflow, context);
  const state = context.state(id);
  // Functions, because the signal can abort during any await of a tick.
  const closing = () => signal.aborted;
  const replacing = () => signal.reason === replaced;
  const cancelled = () => {
    log({ level: "info", msg: "poll cancelled", trigger: id });
    return "cancelled" as const;
  };
  /**
   * Resolves with what the tick did, as its log line says, as soon as that is known. A failing store rejects instead.
   * Either way `held.settled` is left holding what the trigger must still wait for: the source's execution.
   */
  async function tick(held: { settled: Promise<void> }): Promise<PollOutcome> {
    const before = await store.get(id);
    // The trigger stopped during the read, at shutdown or by a replacement. Its poll is not wanted, and is no failure.
    if (closing()) return cancelled();
    const previous = before?.cursor;
    const { polled, settled } = await pollSource(engine, trigger, previous, signal);
    held.settled = settled;
    const polledAt = Date.now();
    // Stopping the trigger cancelled the poll. That is no failure of the source, so its state is left as it was. A
    // replacement leaves the engine open, so whatever the source returned, the replaced trigger starts nothing.
    if (replacing() || ("error" in polled && polled.error === codes.cancelled && closing())) return cancelled();
    if ("error" in polled) {
      await store.set(id, { ...(previous !== undefined && { cursor: previous }), polledAt, error: polled.error });
      log({ level: "error", msg: "poll failed", trigger: id, error: polled.error });
      // Only the change to failing is notified, so a source that stays down notifies once.
      if (before?.error === undefined)
        notifier.send({
          event: "source failing",
          workflow: trigger.workflow,
          trigger: id,
          source: trigger.source,
          code: polled.error,
        });
      return "failed";
    }
    // Store the cursor before the run starts, so the next poll continues after these items whatever an admitted run
    // does. A refused run never started, so the previous cursor goes back and the next poll can return them again.
    const cursor = polled.cursor !== undefined ? polled.cursor : previous;
    await store.set(id, { ...(cursor !== undefined && { cursor }), polledAt });
    // A replacement during the write gets the state from before the tick back, as if the poll had not returned.
    if (replacing()) {
      await store.set(id, before ?? {});
      return cancelled();
    }
    if (polled.items.length && !(await runs.launch(polled.items)))
      await store.set(id, { ...(previous !== undefined && { cursor: previous }), polledAt });
    return polled.items.length ? "items" : "empty";
  }
  return () => {
    const { polling } = state;
    if (polling || (!trigger.overlap && runs.active())) {
      log({ level: "info", msg: "tick skipped", trigger: id, reason: polling ? "polling" : "running" });
      poll(id, polling ? "skipped_polling" : "skipped_running");
      return;
    }
    state.polling = true;
    const held = { settled: Promise.resolve() };
    // A store that fails ends the tick like a failed poll, and the run it would have preceded never starts. The
    // outcome is counted when it is known, and the poll holds the trigger until the source's execution has stopped.
    const ticked = tick(held)
      .then(
        outcome => {
          poll(id, outcome);
        },
        () => {
          log({ level: "error", msg: "poll failed", trigger: id, error: codes.internal });
          poll(id, "failed");
        },
      )
      .then(() => held.settled);
    track(
      ticked.finally(() => {
        state.polling = false;
      }),
    );
  };
}
