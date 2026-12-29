import type { Json, KeyValueStore } from "@quasit/core";

import { failure, guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

import { serialised, validLimit, validText } from "./arguments.js";

const unexpired = "(expires_at IS NULL OR expires_at > $3::double precision)";
const readEntry = `SELECT value FROM quasit_kv WHERE namespace = $1 AND key = $2 AND ${unexpired}`;
const deleteEntry = "DELETE FROM quasit_kv WHERE namespace = $1 AND key = $2";

/**
 * One statement, so the write is atomic. The sweep reads the upsert's result, so it runs after it, and skips rows that
 * another write holds. A set therefore waits only for its own key, before it holds any row, so two sets that sweep each
 * other's key cannot deadlock. One statement must not change a row twice, so the sweep leaves the key being set alone.
 */
const upsertEntry = `WITH written AS (
  INSERT INTO quasit_kv (namespace, key, value, expires_at) VALUES ($1, $2, $4, $5::double precision)
  ON CONFLICT (namespace, key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at
  RETURNING 1
)
DELETE FROM quasit_kv WHERE ctid IN (
  SELECT ctid FROM quasit_kv
  WHERE EXISTS (SELECT FROM written) AND expires_at <= $3::double precision AND NOT (namespace = $1 AND key = $2)
  FOR UPDATE SKIP LOCKED
)`;

// ponytail: scans the whole namespace for the prefix; a range scan on (namespace, key COLLATE "C") is the upgrade once
// a namespace holds very many keys.
const listEntries = `SELECT key, value FROM quasit_kv
WHERE namespace = $1 AND starts_with(key, $2) AND ($4::text IS NULL OR key COLLATE "C" > $4::text)
  AND ${unexpired}
ORDER BY key COLLATE "C" LIMIT $5::bigint`;

/** Values are JSON text, not jsonb, as in the other tables. Expiries are milliseconds of `now`, never the database's. */
export function postgresKeyValueStore(db: Queryable, now: () => number = () => Date.now()): KeyValueStore {
  // ponytail: one operation at a time per store, so a read or sweep takes the clock when its statement is sent and no
  // entry it returns had expired before it became visible; per-namespace queues are the upgrade if throughput matters.
  let tail: Promise<unknown> = Promise.resolve();
  function queued<T>(work: () => Promise<T>) {
    // The guard covers the call too, so a query or clock that throws before it returns a promise is caught as well.
    const next = guarded(tail.catch(() => undefined).then(work));
    tail = next;
    return next;
  }
  return {
    async get(namespace, key) {
      validText(namespace, key);
      return queued(async () => {
        const { rows } = await db.query(readEntry, [namespace, key, now()]);
        return entryOf(rows);
      });
    },
    async set(namespace, key, value, ttlSeconds) {
      validText(namespace, key);
      // Serialized before the first await, so later changes to the caller's value are not stored.
      const text = serialised(value, ttlSeconds);
      // The time-to-live counts from the call, as in memory; the sweep uses the time the statement is sent.
      const expiresAt = expiryOf(now, ttlSeconds);
      await queued(() => db.query(upsertEntry, [namespace, key, now(), text, expiresAt]));
    },
    async delete(namespace, key) {
      validText(namespace, key);
      await queued(() => db.query(deleteEntry, [namespace, key]));
    },
    async list(namespace, { prefix = "", after, limit }) {
      validText(namespace, prefix, ...(after === undefined ? [] : [after]));
      validLimit(limit);
      return queued(async () => {
        const { rows } = await db.query(listEntries, [namespace, prefix, now(), after ?? null, limit]);
        return entriesOf(rows);
      });
    },
  };
}

function entryOf(rows: unknown[]) {
  const row = rows[0] as { value: string } | undefined;
  return row && { value: JSON.parse(row.value) as Json };
}

function entriesOf(rows: unknown[]) {
  return (rows as { key: string; value: string }[]).map(row => ({
    key: row.key,
    value: JSON.parse(row.value) as Json,
  }));
}

/** When an entry set now expires, refusing a clock that throws with the store's fixed message. */
function expiryOf(now: () => number, ttlSeconds: number | undefined) {
  try {
    return ttlSeconds === undefined ? null : now() + ttlSeconds * 1000;
  } catch (error) {
    throw failure(error);
  }
}
