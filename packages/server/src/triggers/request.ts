import { isDeepStrictEqual } from "node:util";

import type { Ticked } from "./held.js";
import { replaced, type TickContext } from "./run.js";
import { scheduleTick } from "./schedule.js";
import { triggerTick } from "./tick.js";
import type { ServerTrigger } from "./server-trigger.js";

/** What a tick asked for came to: what it did, or that a settings write (`replaced`) or shutdown cancelled it. */
export type Requested = Exclude<Ticked, "cancelled"> | "replaced" | "closed";

interface RequestedTick {
  readonly trigger: ServerTrigger;
  readonly cancel: AbortController;
}

function keepUnchanged(ticking: Set<RequestedTick>, next: readonly ServerTrigger[]) {
  const current = new Map(next.map(trigger => [trigger.id, trigger]));
  for (const entry of ticking) {
    const now = current.get(entry.trigger.id);
    if (now && isDeepStrictEqual(now.config, entry.trigger.config)) {
      entry.trigger.name = now.name;
    } else {
      ticking.delete(entry);
      entry.cancel.abort(replaced);
    }
  }
}

/**
 * Ticks asked for beside the timers, made by the trigger's own tick under the guard the timer's tick shares, so neither
 * runs beside the other, and recorded as started by a request. A schedule's is a firing for now. A workflow switched off
 * runs no timer, and its tick is made all the same. Each tick has its own signal, which a replacement aborts unless the
 * trigger is unchanged among those it is given, and `stop` aborts.
 */
export function requestedTicks(shared: Omit<TickContext, "signal" | "origin">) {
  const ticking = new Set<RequestedTick>();
  return {
    /** Tick now, or `running` when the trigger is busy. Resolves as soon as what the tick did is known. */
    request(trigger: ServerTrigger): Promise<Requested> | "running" {
      const cancel = new AbortController();
      const context = { ...shared, signal: cancel.signal, origin: "request" as const };
      const started =
        "schedule" in trigger ? scheduleTick(trigger, context)(new Date()) : triggerTick(trigger, context).request();
      if (typeof started === "string") {
        return "running";
      }
      const entry = { trigger, cancel };
      ticking.add(entry);
      const done = started.then((ticked): Requested => {
        if (ticked !== "cancelled") {
          return ticked;
        }
        return cancel.signal.reason === replaced ? "replaced" : "closed";
      });
      shared.track(
        done.then(() => {
          ticking.delete(entry);
        }),
      );
      return done;
    },
    /** Keep each tick whose trigger `next` holds unchanged, under its name now, and cancel the others. */
    replace(next: readonly ServerTrigger[]) {
      keepUnchanged(ticking, next);
    },
    stop() {
      for (const { cancel } of ticking) {
        cancel.abort();
      }
      ticking.clear();
    },
  };
}
