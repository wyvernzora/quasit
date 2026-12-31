import { randomUUID } from "node:crypto";

import { codes, QuasitError } from "@quasit/core";

import { clock } from "../database-clock.js";
import { guarded, validText } from "../failure.js";
import type { Queryable } from "../queryable.js";

/** One win of a key. Whoever wins the key again, the same holder included, gets another `id`. */
export interface LeaseAcquisition {
  readonly key: string;
  readonly id: string;
  /** Epoch milliseconds of the database's clock. The lease is held before this time and free at it. */
  readonly expiresAt: number;
  /** The index of the key's first occurrence in the keys of the claim. */
  readonly position: number;
}

export interface LeaseClaim {
  readonly keys: readonly string[];
  readonly ttlSeconds: number;
  readonly limit: number;
}

/** Some of the acquisitions a caller counts on are no longer its own, so it must change nothing under any of them. */
export class LeaseLostError extends Error {
  override name = "LeaseLostError";
  readonly code = "lease_lost";

  constructor(readonly keys: readonly string[]) {
    super("Leases were lost");
  }
}

export const leaseAcquisitionSchema = `CREATE TABLE IF NOT EXISTS quasit_lease_acquisitions (
  key text PRIMARY KEY,
  id text NOT NULL,
  expires_at double precision NOT NULL
)`;

/**
 * Locks every key of a claim, which `FOR UPDATE` cannot do for a key without a row: such a key gets a row that has
 * always been expired. A row that exists is locked by the conflict clause, which changes nothing.
 */
const lockClaimedKeys = `INSERT INTO quasit_lease_acquisitions (key, id, expires_at)
SELECT key, id, '-infinity' FROM unnest($1::text[], $2::text[]) AS wanted(key, id) ORDER BY key COLLATE "C"
ON CONFLICT (key) DO UPDATE SET id = excluded.id WHERE false`;

const lockRows = `SELECT FROM quasit_lease_acquisitions WHERE key = ANY($1::text[])
ORDER BY key COLLATE "C" FOR UPDATE`;

const takeFreeKeys = `WITH ${clock}, free AS (
  SELECT wanted.key, wanted.id, wanted.position
  FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS wanted(key, id, position)
  JOIN quasit_lease_acquisitions AS lease ON lease.key = wanted.key
  CROSS JOIN clock
  WHERE lease.expires_at <= clock.now
  ORDER BY wanted.position LIMIT $3::integer
), won AS (
  UPDATE quasit_lease_acquisitions AS lease
  SET id = free.id, expires_at = floor(clock.now + $4::double precision)
  FROM free CROSS JOIN clock WHERE lease.key = free.key
  RETURNING lease.key, lease.id, lease.expires_at, free.position
)
SELECT key, id, expires_at AS "expiresAt" FROM won ORDER BY position`;

const dropUnusedRows = `DELETE FROM quasit_lease_acquisitions
WHERE key = ANY($1::text[]) AND expires_at = '-infinity'`;

const findLostKeys = `WITH ${clock}
SELECT DISTINCT counted.key FROM unnest($1::text[], $2::text[]) AS counted(key, id) CROSS JOIN clock
WHERE NOT EXISTS (
  SELECT FROM quasit_lease_acquisitions AS lease
  WHERE lease.key = counted.key AND lease.id = counted.id AND lease.expires_at > clock.now
)`;

const releaseRows = `DELETE FROM quasit_lease_acquisitions AS lease
USING unnest($1::text[], $2::text[]) AS released(key, id)
WHERE lease.key = released.key AND lease.id = released.id`;

/**
 * Lock all of these keys in the order in which the functions below lock theirs, so that a caller that needs several of
 * them, each for other keys, can wait for no other in a circle. A key without a row gets one, which `claimLeases` drops
 * again for a key that it is asked for. With one for any other key the transaction must not commit.
 */
export async function lockLeases(db: Queryable, given: readonly string[]) {
  const keys = [...new Set(given)];
  validText(...keys);
  await guarded(db.query(lockClaimedKeys, [keys, keys.map(() => randomUUID())]));
}

/**
 * Try the keys in order and take up to `limit` that nobody holds, in the order of their positions. Waits for every
 * other transaction that has one of the keys locked. `db` is a session in a transaction of the caller, here and in the
 * functions below, and nothing is won unless that commits. The transaction must be at `READ COMMITTED`: at `REPEATABLE
 * READ` a claim can win nothing, without an error, for a key that is free.
 */
export async function claimLeases(db: Queryable, claim: LeaseClaim): Promise<LeaseAcquisition[]> {
  const given = [...claim.keys];
  validText(...given);
  const ttlMs = claim.ttlSeconds * 1000;
  // Of the milliseconds, since a finite number of seconds can be an infinite number of them. The expiry is rounded down
  // to a whole millisecond, so a shorter lease could be lost as it is won.
  if (!Number.isFinite(ttlMs) || ttlMs < 1) {
    throw new QuasitError(codes.invalid, "The time to live of a lease must be finite and at least a millisecond");
  }
  const keys = [...new Set(given)];
  // No claim wins more keys than it names, and a larger limit would not fit the integer parameter.
  const limit = Math.min(claim.limit, keys.length);
  if (limit <= 0) {
    return [];
  }
  const ids = keys.map(() => randomUUID());
  await guarded(db.query(lockClaimedKeys, [keys, ids]));
  const { rows } = await guarded(db.query(takeFreeKeys, [keys, ids, limit, ttlMs]));
  await guarded(db.query(dropUnusedRows, [keys]));
  const won = rows as Omit<LeaseAcquisition, "position">[];
  return won.map(lease => ({ ...lease, position: given.indexOf(lease.key) }));
}

/**
 * Fail with a `LeaseLostError` unless every one of the acquisitions is still held. Pass all that the caller counts on,
 * not only those of the keys it is about to change something for, and count on one only after the transaction that
 * claimed it has committed. Once this resolves nobody else can take or release those until the transaction ends, so
 * what the caller writes in it is written under its own leases. When this fails the caller writes nothing, and the
 * leases it still has stay until they are released or expire.
 */
export async function requireLeases(db: Queryable, outstanding: readonly LeaseAcquisition[]) {
  const { keys, ids } = columns(outstanding);
  await guarded(db.query(lockRows, [keys]));
  const { rows } = await guarded(db.query(findLostKeys, [keys, ids]));
  if (rows.length) {
    throw new LeaseLostError((rows as { key: string }[]).map(({ key }) => key));
  }
}

/** Give the leases back. An acquisition that is no longer the current one of its key changes nothing. */
export async function releaseLeases(db: Queryable, acquisitions: readonly LeaseAcquisition[]) {
  const { keys, ids } = columns(acquisitions);
  await guarded(db.query(lockRows, [keys]));
  await guarded(db.query(releaseRows, [keys, ids]));
}

function columns(acquisitions: readonly LeaseAcquisition[]) {
  const keys = acquisitions.map(({ key }) => key);
  const ids = acquisitions.map(({ id }) => id);
  validText(...keys);
  validText(...ids);
  return { keys, ids };
}
