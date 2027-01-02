import type { LeaseStore } from "@quasit/core";

import { guarded, validText } from "../../../dist/store/failure.js";
import type { Queryable } from "../../../dist/store/queryable.js";

export const leaseTable = `CREATE TABLE IF NOT EXISTS quasit_leases (
  key text PRIMARY KEY,
  expires_at double precision NOT NULL
)`;

/**
 * One statement, so the claim is atomic on any connection a pool hands out. The first data-modifying part removes
 * expired leases of other keys; the keys of this claim are left to the upsert, since one statement must not change a
 * row twice. Each key keeps its first position, the keys free at `$1` are taken in order up to `$3`, and the conflict
 * clause takes over only an expired lease, so a rival that won a key meanwhile keeps it.
 */
const claimKeys = `WITH swept AS (
  DELETE FROM quasit_leases WHERE expires_at <= $1::double precision AND key <> ALL($2::text[])
), wanted AS (
  SELECT key, min(position) AS position FROM unnest($2::text[]) WITH ORDINALITY AS given(key, position) GROUP BY key
), free AS (
  SELECT key, position FROM wanted
  WHERE NOT EXISTS (
    SELECT 1 FROM quasit_leases held WHERE held.key = wanted.key AND held.expires_at > $1::double precision
  )
  ORDER BY position LIMIT $3::integer
)
INSERT INTO quasit_leases (key, expires_at) SELECT key, $4::double precision FROM free
ON CONFLICT (key) DO UPDATE SET expires_at = excluded.expires_at
WHERE quasit_leases.expires_at <= $1::double precision
RETURNING key`;

const releaseKeys = "DELETE FROM quasit_leases WHERE key = ANY($1::text[])";

/** Expiries are milliseconds of `now`, never the database's clock, because one server holds the database. */
export function postgresLeaseStore(db: Queryable, now: () => number = () => Date.now()): LeaseStore {
  // ponytail: one queue for every key of the store, so a claim always sees the one before it and never loses part of
  // its selection to a rival; that caps throughput at one round trip at a time. Claims that run in parallel can also
  // abort as a deadlock when their keys or sweeps cross, so running them in parallel needs a retry of a claim that
  // failed that way or won fewer keys than it could.
  let tail: Promise<unknown> = Promise.resolve();
  function queued<T>(work: () => Promise<T>) {
    // The guard covers the call too, so a query or clock that throws before it returns a promise is caught as well.
    const next = guarded(tail.catch(() => undefined).then(work));
    tail = next;
    return next;
  }
  return {
    async claim(keys, ttlSeconds, limit) {
      // Copied before any wait, so a caller that changes its array afterwards changes nothing.
      const given = [...keys];
      validText(...given);
      if (!given.length) {
        return [];
      }
      const { rows } = await queued(() => {
        const claimedAt = now();
        // No claim wins more keys than it names, and a larger limit would not fit the integer parameter.
        return db.query(claimKeys, [claimedAt, given, Math.min(limit, given.length), claimedAt + ttlSeconds * 1000]);
      });
      const wonKeys = new Set((rows as { key: string }[]).map(row => row.key));
      // Only the first of equal keys can have won.
      return given.map(key => wonKeys.delete(key));
    },
    async release(keys) {
      const given = [...keys];
      validText(...given);
      if (given.length) {
        await queued(() => db.query(releaseKeys, [given]));
      }
    },
  };
}
