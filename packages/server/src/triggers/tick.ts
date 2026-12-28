import { heldTicks, type Ticked } from "./held.js";
import { pollSource } from "./poll.js";
import { named, type TickContext, triggerRuns } from "./run.js";
import type { PolledTrigger } from "./server-trigger.js";
import { cancelledByStop, stopChecks } from "./stop-checks.js";
import { nextCursor, restoreBefore, type TriggerState, withCursor } from "./tick-state.js";

/** Log a failed poll and notify the change to failing, and give the tick's result. */
function reportFailing(
  trigger: PolledTrigger,
  before: TriggerState,
  error: string,
  { log, notifier }: Pick<TickContext, "log" | "notifier">,
) {
  log({ level: "error", msg: "poll failed", ...named(trigger), error });
  // Only the change to failing is notified, so a source that stays down notifies once.
  if (before?.error === undefined) {
    notifier.send({
      event: "source failing",
      task: trigger.task,
      ...named(trigger),
      source: trigger.source,
      code: error,
    });
  }
  return { failed: error };
}

/**
 * Return the ticks for one trigger: the timer's, and one asked for. Neither ticks while the trigger's previous poll is
 * in flight, and, unless the trigger allows overlap, while a run it started is active. Either lasts until its execution
 * has stopped, even after a timeout settled its result. Otherwise a tick polls with the cursor stored for the workflow
 * and its source, stores the new state and starts one run of the workflow's task when the poll returned items.
 */
export function triggerTick(trigger: PolledTrigger, context: TickContext) {
  const { stateKey } = trigger;
  const { engine, store, log, signal, notifier } = context;
  const runs = triggerRuns(trigger, context);
  const { closing, replacing, cancelled } = stopChecks(trigger, signal, log);
  /**
   * Resolves with what the tick did, as its log line says, as soon as that is known. A failing store rejects instead.
   * Either way `held.settled` is left holding what the trigger must still wait for: the source's execution.
   */
  async function tick(held: { settled: Promise<void> }): Promise<Ticked> {
    const before = await store.get(stateKey);
    // The trigger stopped during the read, at shutdown or by a replacement. Its poll is not wanted, and is no failure.
    if (closing()) {
      return cancelled();
    }
    const previous = before?.cursor;
    const { polled, settled } = await pollSource(engine, trigger, previous, signal);
    held.settled = settled;
    const polledAt = Date.now();
    // Stopping the trigger cancelled the poll. That is no failure of the source, so its state is left as it was. A
    // replacement leaves the engine open, so whatever the source returned, the replaced trigger starts nothing.
    if (replacing() || cancelledByStop(polled, closing)) {
      return cancelled();
    }
    // A replacement during a write gets the state from before the tick back, as if the poll had not returned.
    const restored = restoreBefore(store, stateKey, before, cancelled);
    if ("error" in polled) {
      await store.set(stateKey, { ...withCursor(previous), polledAt, error: polled.error });
      if (replacing()) {
        return restored();
      }
      return reportFailing(trigger, before, polled.error, { log, notifier });
    }
    // Store the cursor before the run starts, so the next poll continues after these items whatever an admitted run
    // does. A refused run never started, so the previous cursor goes back and the next poll can return them again.
    await store.set(stateKey, { ...withCursor(nextCursor(polled, previous)), polledAt });
    if (replacing()) {
      return restored();
    }
    if (!polled.items.length) {
      return "empty";
    }
    const launched = await runs.launch(polled.items);
    if ("refused" in launched) {
      await store.set(stateKey, { ...withCursor(previous), polledAt });
    }
    return launched;
  }
  return heldTicks(trigger, context, runs.active, tick);
}
