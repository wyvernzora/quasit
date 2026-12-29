import type { Secrets } from "@quasit/connections";
import type { JsonObject } from "@quasit/core";

import type { Built } from "./lease.js";
import { leaseOn, type Offer, offerOf, problemsOf } from "./offer.js";
import type { Deployed } from "./problems.js";
import { closeUntaken, forgetWhenClosed, retireReplaced, trackBuilt } from "./replaced.js";
import { nextSlots, type Slot } from "./slot.js";

/** The secrets `setting` holds, and for the rest what `secrets` answers. */
function settingFirst(setting: ReadonlyMap<string, string>, secrets: Secrets): Secrets {
  return name => {
    const value = setting.get(name);
    return value === undefined ? secrets(name) : { value };
  };
}

export type ConnectionHolder = ReturnType<typeof connectionHolder>;

/**
 * The connections of the stored settings, built with the secrets `secrets` answers. An entry that is structurally
 * unchanged, and whose secrets answer as they did when it was built, keeps what it built. One that is changed, removed
 * or whose secret changed is closed once every lease that holds it is released, and at the latest by `close`, so nothing
 * is closed under a run that started with it.
 */
export function connectionHolder(secrets: Secrets) {
  let slots = new Map<string, Slot>();
  /** What the last check built for entries the document did not hold, which the next write that holds them takes up. */
  let trial = new Map<string, Slot>();
  const every = new Set<Built>();
  let offered: Offer = { using: [], sources: [], broken: new Set(), working: new Map() };
  /**
   * The slot of each entry: the one held or last checked when the entry is structurally unchanged, key order ignored,
   * and its secrets answer as they did, else a new one. What the last check built and `next` does not take up is
   * closed, as nothing has used it.
   */
  function slotsOf(connections: JsonObject, lookup: Secrets = secrets) {
    const next = nextSlots(connections, [slots, trial], lookup);
    closeUntaken(trial, next);
    trial = new Map();
    return next;
  }
  return {
    /** Hold the connections offered now until the lease is released. */
    acquire: () => leaseOn(() => offered),
    /** The fingerprint of the working connection of that name, or null when there is none. */
    identity: (name: string) => offered.working.get(name)?.identity ?? null,
    /** The names of the working connections. */
    names: () => [...offered.working.keys()],
    /**
     * The problems `connections` would have over `deployed` once the secrets `setting` hold their values, so that what
     * it builds is taken up by the write that sets them. Changes nothing that runs.
     */
    problems(connections: JsonObject, deployed: Deployed, setting: ReadonlyMap<string, string>) {
      const next = slotsOf(connections, settingFirst(setting, secrets));
      trial = new Map([...next].filter(([name, slot]) => slots.get(name) !== slot));
      return problemsOf(next, deployed);
    },
    /** Offer the connections of `connections` that work over `deployed` to whatever starts next, and name the rest. */
    apply(connections: JsonObject, deployed: Deployed) {
      // A retired connection is forgotten once it has closed, at the latest by the next apply.
      forgetWhenClosed(every);
      const next = slotsOf(connections);
      retireReplaced(slots, next);
      slots = next;
      const found = problemsOf(next, deployed);
      trackBuilt(next, every);
      offered = offerOf(next, found);
      return found;
    },
    /** Close every connection built, those a check left for the next write included, once the engine has closed. */
    async close() {
      trackBuilt(trial, every);
      for (const built of every) {
        built.kept = false;
      }
      await Promise.all([...every].map(built => (built.closed ??= built.connections.close())));
    },
  };
}
