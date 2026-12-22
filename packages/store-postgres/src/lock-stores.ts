import { codes, type KeyValueStore, QuasitError } from "@quasit/core";

import { postgresKeyValueStore } from "./postgres-key-value-store.js";
import { postgresRunStore } from "./postgres-run-store.js";
import type { Queryable } from "./queryable.js";

/**
 * What runs on the lock session rather than through the pool, so that once the session is gone, and another server may
 * hold the lock, none of it reaches the database. A write the session sent before it ended dies with it, even one
 * that a lock held until then. `dropped` says whether the loss has been noticed, which names the failure.
 */
export function lockStores(session: Queryable, dropped: () => boolean) {
  const lost = (error: unknown): never => {
    throw dropped() ? new QuasitError(codes.unavailable, "Lost the database lock", { cause: error }) : error;
  };
  const marking = postgresRunStore(session);
  const entries = postgresKeyValueStore(session);
  const keyValues: KeyValueStore = {
    get: (namespace, key) => entries.get(namespace, key).catch(lost),
    set: (namespace, key, value, ttlSeconds) => entries.set(namespace, key, value, ttlSeconds).catch(lost),
    delete: (namespace, key) => entries.delete(namespace, key).catch(lost),
    list: (namespace, options) => entries.list(namespace, options).catch(lost),
  };
  return { interruptUnfinished: () => marking.interruptUnfinished().catch(lost), keyValues };
}
