import { type Built, settle } from "./lease.js";
import { ConnectionProblem } from "./problems.js";
import type { Slot } from "./slot.js";

/** Whether `next` no longer holds what `name` built in a slot that built a connection. */
function replaced(next: ReadonlyMap<string, Slot>, name: string, built: Slot["built"]): built is Built {
  return next.get(name)?.built !== built && !(built instanceof ConnectionProblem);
}

/** Close what a check built that `next` does not take up, as nothing has used it. */
export function closeUntaken(trial: ReadonlyMap<string, Slot>, next: ReadonlyMap<string, Slot>) {
  for (const [name, { built }] of trial) {
    if (replaced(next, name, built)) {
      void built.connections.close().catch(() => undefined);
    }
  }
}

/** Let what `next` no longer holds close once no lease holds it. */
export function retireReplaced(slots: ReadonlyMap<string, Slot>, next: ReadonlyMap<string, Slot>) {
  for (const [name, { built }] of slots) {
    if (replaced(next, name, built)) {
      built.kept = false;
      settle(built);
    }
  }
}

/** Add each connection `slots` built to `every`, in order. */
export function trackBuilt(slots: ReadonlyMap<string, Slot>, every: Set<Built>) {
  for (const { built } of slots.values()) {
    if (!(built instanceof ConnectionProblem)) {
      every.add(built);
    }
  }
}

export function forgetWhenClosed(every: Set<Built>) {
  for (const built of every) {
    void built.closed?.then(() => every.delete(built));
  }
}
