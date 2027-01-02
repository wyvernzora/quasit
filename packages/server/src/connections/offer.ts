import type { ToolSource } from "@quasit/core";

import { type Built, type Lease, lease } from "./lease.js";
import { ConnectionProblem } from "./problems.js";
import type { Slot } from "./slot.js";

/** What is offered to whatever starts next. */
export interface Offer {
  readonly using: Built[];
  readonly sources: ToolSource[];
  /** The working connections by name. */
  readonly working: ReadonlyMap<string, Slot>;
}

/** The working connections of `slots`. */
export function offerOf(slots: ReadonlyMap<string, Slot>): Offer {
  const using: Built[] = [];
  const working = new Map<string, Slot>();
  for (const [name, slot] of slots) {
    const { built } = slot;
    if (!(built instanceof ConnectionProblem)) {
      using.push(built);
      working.set(name, slot);
    }
  }
  return { using, sources: using.flatMap(({ connections }) => connections.sources), working };
}

/** A lease that also tells which connections it holds. */
export interface IdentifiedLease extends Lease {
  /** The connection's fingerprint, or null when none of that name worked. */
  readonly identity: (name: string) => string | null;
  /** Whether the connection held is still the one offered. One built again is another. */
  readonly isCurrent: (name: string) => boolean;
}

/** A lease on what `now` answers at this call, which compares that with what it answers later. */
export function leaseOn(now: () => Offer): IdentifiedLease {
  const { using, sources, working } = now();
  return {
    ...lease(using, sources),
    identity: name => working.get(name)?.identity ?? null,
    isCurrent: name => working.has(name) && working.get(name) === now().working.get(name),
  };
}
