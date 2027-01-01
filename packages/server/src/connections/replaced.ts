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
function retireReplaced(slots: ReadonlyMap<string, Slot>, next: ReadonlyMap<string, Slot>) {
  for (const [name, { built }] of slots) {
    if (replaced(next, name, built)) {
      built.kept = false;
      settle(built);
    }
  }
}

/** Add each connection `slots` built to `every`, in order. */
function trackBuilt(slots: ReadonlyMap<string, Slot>, every: Set<Built>) {
  for (const { built } of slots.values()) {
    if (!(built instanceof ConnectionProblem)) {
      every.add(built);
    }
  }
}

function forgetWhenClosed(every: Set<Built>) {
  for (const built of every) {
    const forget = () => every.delete(built);
    // Whoever closed it is told of a failure.
    void built.closed?.then(forget, forget);
  }
}

/** Every connection that was built and may still be open, whoever holds what it was built for. */
export function builtConnections() {
  const every = new Set<Built>();
  return {
    track: (slots: ReadonlyMap<string, Slot>) => {
      trackBuilt(slots, every);
    },
    /** Hold `next` in the place of `slots`. What is not held any more closes once no lease holds it either. */
    replace(slots: ReadonlyMap<string, Slot>, next: ReadonlyMap<string, Slot>) {
      // A retired connection is forgotten once it has closed, at the latest by the next replacement.
      forgetWhenClosed(every);
      retireReplaced(slots, next);
      trackBuilt(next, every);
    },
    /** Close each of them, also one that a lease still holds. */
    async close() {
      for (const built of every) {
        built.kept = false;
      }
      await Promise.all([...every].map(built => (built.closed ??= built.connections.close())));
    },
  };
}
