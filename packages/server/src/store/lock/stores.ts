import type { KeyValueStore } from "@quasit/core";

import { postgresKeyValueStore } from "../key-values/store.js";
import { postgresRunStore } from "../runs/store.js";

import { lostLock, type SerializedSession } from "./serialized.js";

/**
 * What runs on the lock session rather than through the pool, so that once the session is gone, and another server may
 * hold the lock, none of it reaches the database. A write the session sent before it ended dies with it, even one
 * that a lock held until then. `dropped` says whether the loss has been noticed, which names the failure.
 *
 * Each call is admitted here, not when its query is sent, since entries wait for each other before that: a decision
 * that waited for an entry behind another's would wait for itself.
 */
export function lockStores(session: SerializedSession, dropped: () => boolean) {
  const sessionRuns = postgresRunStore(session.db);
  const sessionEntries = postgresKeyValueStore(session.db);
  const onLock = <Result>(operation: () => Promise<Result>) =>
    session.admit(operation).catch((error: unknown) => {
      throw dropped() ? lostLock(error) : error;
    });
  const keyValues: KeyValueStore = {
    get: (namespace, key) => onLock(() => sessionEntries.get(namespace, key)),
    set: (namespace, key, value, ttlSeconds) => onLock(() => sessionEntries.set(namespace, key, value, ttlSeconds)),
    delete: (namespace, key) => onLock(() => sessionEntries.delete(namespace, key)),
    list: (namespace, options) => onLock(() => sessionEntries.list(namespace, options)),
  };
  return { interruptUnfinished: () => onLock(() => sessionRuns.interruptUnfinished()), keyValues };
}
