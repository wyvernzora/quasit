import { codes } from "@quasit/core";

import { pollSource } from "./trigger-poll.js";
import { type TickContext, triggerRuns } from "./trigger-run.js";
import type { PolledTrigger } from "./triggers.js";

/**
 * Return the tick for one trigger. A tick is skipped while the trigger's previous poll is in flight, and, unless the
 * trigger allows overlap, while a run it started is active. Either lasts until its execution has stopped, even after a
 * timeout settled its result. Otherwise it polls with the stored cursor, stores the new state and starts one run of the
 * workflow when the poll returned items.
 */
export function triggerTick(trigger: PolledTrigger, context: TickContext) {
  const { id } = trigger;
  const { engine, store, log, track, signal } = context;
  const runs = triggerRuns(id, trigger.workflow, context);
  let polling = false;
  async function tick() {
    const previous = (await store.get(id))?.cursor;
    const { polled, settled } = await pollSource(engine, trigger, previous, signal);
    try {
      const polledAt = Date.now();
      // Shutdown cancelled the poll. That is no failure of the source, so its state is left as it was.
      if ("error" in polled && polled.error === codes.cancelled && signal.aborted) {
        log({ level: "info", msg: "poll cancelled", trigger: id });
        return;
      }
      if ("error" in polled) {
        await store.set(id, { ...(previous !== undefined && { cursor: previous }), polledAt, error: polled.error });
        log({ level: "error", msg: "poll failed", trigger: id, error: polled.error });
        return;
      }
      // Store the cursor before the run starts, so the next poll continues after these items whatever an admitted run
      // does. A refused run never started, so the previous cursor goes back and the next poll can return them again.
      const cursor = polled.cursor !== undefined ? polled.cursor : previous;
      await store.set(id, { ...(cursor !== undefined && { cursor }), polledAt });
      if (polled.items.length && !(await runs.launch(polled.items)))
        await store.set(id, { ...(previous !== undefined && { cursor: previous }), polledAt });
    } finally {
      // The poll holds the trigger until the source's execution has stopped.
      await settled;
    }
  }
  return () => {
    if (polling || (!trigger.overlap && runs.active())) {
      log({ level: "info", msg: "tick skipped", trigger: id, reason: polling ? "polling" : "running" });
      return;
    }
    polling = true;
    // A store that fails ends the tick like a failed poll, and the run it would have preceded never starts.
    const ticked = tick().catch(() => {
      log({ level: "error", msg: "poll failed", trigger: id, error: codes.internal });
    });
    track(
      ticked.finally(() => {
        polling = false;
      }),
    );
  };
}
