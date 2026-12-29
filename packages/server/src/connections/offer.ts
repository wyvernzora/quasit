import type { ToolSource } from "@quasit/core";

import { type Built, type Lease, lease } from "./lease.js";
import { ConnectionProblem, type Deployed, takenName } from "./problems.js";
import type { Slot } from "./slot.js";

/** What the holder offers to whatever starts next. */
export interface Offer {
  readonly using: Built[];
  readonly sources: ToolSource[];
  readonly broken: Set<string>;
  /** The working connections by name. */
  readonly working: ReadonlyMap<string, Slot>;
}

/** Stands for a broken connection, so a run that binds one of its tools fails as the connection being unavailable. */
const unavailable = (name: string): ToolSource => ({
  name,
  list: () => Promise.reject(new Error("Broken connection")),
});

export const problemsOf = (slots: ReadonlyMap<string, Slot>, deployed: Deployed) =>
  [...slots].flatMap(
    ([name, { built }]) => (built instanceof ConnectionProblem ? built : takenName(name, deployed)) ?? [],
  );

/** The working connections of `slots`, those named in `found` left out and offered as unavailable sources. */
export function offerOf(slots: ReadonlyMap<string, Slot>, found: ReturnType<typeof problemsOf>): Offer {
  const broken = new Set(found.map(({ name }) => name));
  const using: Built[] = [];
  const working = new Map<string, Slot>();
  for (const [name, slot] of slots) {
    const { built } = slot;
    if (built instanceof ConnectionProblem || broken.has(name)) {
      continue;
    }
    using.push(built);
    working.set(name, slot);
  }
  const sources = [...using.flatMap(({ connections }) => connections.sources), ...[...broken].map(unavailable)];
  return { using, sources, broken, working };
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
  const { using, sources, broken, working } = now();
  return {
    ...lease(using, sources, broken),
    identity: name => working.get(name)?.identity ?? null,
    isCurrent: name => working.has(name) && working.get(name) === now().working.get(name),
  };
}
