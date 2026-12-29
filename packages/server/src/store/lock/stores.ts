import { codes, type KeyValueStore, QuasitError } from "@quasit/core";

import { postgresKeyValueStore } from "../key-values/store.js";
import { postgresRunStore } from "../runs/store.js";
import type { Queryable } from "../queryable.js";

/**
 * What runs on the lock session rather than through the pool, so that once the session is gone, and another server may
 * hold the lock, none of it reaches the database. A write the session sent before it ended dies with it, even one
 * that a lock held until then. `dropped` says whether the loss has been noticed, which names the failure.
 */
export function lockStores(session: Queryable, dropped: () => boolean) {
  const failAsLost = (error: unknown): never => {
    throw dropped() ? new QuasitError(codes.unavailable, "Lost the database lock", { cause: error }) : error;
  };
  const sessionRuns = postgresRunStore(session);
  const sessionEntries = postgresKeyValueStore(session);
  const keyValues: KeyValueStore = {
    get: (namespace, key) => sessionEntries.get(namespace, key).catch(failAsLost),
    set: (namespace, key, value, ttlSeconds) => sessionEntries.set(namespace, key, value, ttlSeconds).catch(failAsLost),
    delete: (namespace, key) => sessionEntries.delete(namespace, key).catch(failAsLost),
    list: (namespace, options) => sessionEntries.list(namespace, options).catch(failAsLost),
  };
  return { interruptUnfinished: () => sessionRuns.interruptUnfinished().catch(failAsLost), keyValues };
}
