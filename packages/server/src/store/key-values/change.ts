import type { Json } from "@quasit/core";

import { clock } from "../database-clock.js";
import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

import { serialised, validText } from "./arguments.js";

export interface EntryName {
  readonly namespace: string;
  readonly key: string;
}

/**
 * `FOR UPDATE` cannot lock a key without a row, so such a key gets a row that has always been expired. A row that exists
 * is locked by the conflict clause, which changes nothing.
 */
const lockKey = `INSERT INTO quasit_kv (namespace, key, value, expires_at) VALUES ($1, $2, 'null', '-infinity')
ON CONFLICT (namespace, key) DO UPDATE SET value = excluded.value WHERE false`;

/** Also removes what has expired, as every set does, but for what another transaction has locked. */
const setLocked = `WITH ${clock}, written AS (
  UPDATE quasit_kv SET value = $3, expires_at = floor(clock.now + $4::double precision * 1000)
  FROM clock WHERE namespace = $1 AND key = $2
)
DELETE FROM quasit_kv WHERE ctid IN (
  SELECT entry.ctid FROM quasit_kv AS entry CROSS JOIN clock
  WHERE entry.expires_at <= clock.now AND NOT (entry.namespace = $1 AND entry.key = $2)
  FOR UPDATE OF entry SKIP LOCKED
)`;

const deleteLocked = "DELETE FROM quasit_kv WHERE namespace = $1 AND key = $2";

/**
 * Wait until no other transaction has the entry, whether it exists or not, and keep it until this one ends. `db` is a
 * session in a transaction of the caller at `READ COMMITTED`, here and below. The caller must then set or delete the
 * entry, or roll back.
 */
export async function lockEntry(db: Queryable, { namespace, key }: EntryName) {
  validText(namespace, key);
  await guarded(db.query(lockKey, [namespace, key]));
}

/** Set an entry that the transaction has locked. Its time to live counts from now, by the database's clock. */
export async function setLockedEntry(db: Queryable, { namespace, key }: EntryName, value: Json, ttlSeconds?: number) {
  const text = serialised(value, ttlSeconds);
  await guarded(db.query(setLocked, [namespace, key, text, ttlSeconds ?? null]));
}

export async function deleteLockedEntry(db: Queryable, { namespace, key }: EntryName) {
  await guarded(db.query(deleteLocked, [namespace, key]));
}
