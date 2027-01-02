import { randomUUID } from "node:crypto";

import { inMemoryLeaseStore, type LeaseStore } from "@quasit/core";

/** One win of a key. Its `id` differs from that of every other win, also of the same key. */
export interface LeaseName {
  readonly key: string;
  readonly id: string;
}

/** `expiresAt` is in epoch milliseconds. `position` is where the claim's input first names the key. */
export interface Acquisition extends LeaseName {
  readonly expiresAt: number;
  readonly position: number;
}

/**
 * What an operation did to the leases, to be recorded with it. Only a claim acquires and only a release releases.
 * `released` names the wins the release was for, whether it ended them or they had already expired.
 */
export interface LeaseRecord {
  readonly acquired?: readonly Acquisition[];
  readonly released?: readonly LeaseName[];
}

/** The operation being applied, for which the store writes the record. */
export interface Turn {
  readonly at: number;
  record: LeaseRecord;
}

interface NamedLeaseStore extends LeaseStore {
  /** Whether a key was won and not given back, also if its lease has expired. */
  readonly holdsAny: () => boolean;
}

/** A lease store that tells the wins of a key apart. It must be called for one turn at a time. */
export function namedLeaseStore(turn: () => Turn): NamedLeaseStore {
  const store = inMemoryLeaseStore(() => turn().at);
  const held = new Map<string, string>();
  return {
    holdsAny: () => held.size > 0,
    async claim(keys, ttlSeconds, limit) {
      const won = await store.claim(keys, ttlSeconds, limit);
      const expiresAt = turn().at + ttlSeconds * 1000;
      const acquired = keys.flatMap((key, position) =>
        won[position] ? [{ key, id: randomUUID(), expiresAt, position }] : [],
      );
      for (const { key, id } of acquired) {
        held.set(key, id);
      }
      turn().record = { acquired };
      return won;
    },
    async release(keys) {
      const released = namesOf(keys, held);
      // A key nobody holds still goes to the store, which refuses one that is not valid text.
      await store.release(keys);
      for (const key of keys) {
        held.delete(key);
      }
      turn().record = { released };
    },
  };
}

function namesOf(keys: readonly string[], held: ReadonlyMap<string, string>): LeaseName[] {
  return [...new Set(keys)].flatMap(key => {
    const id = held.get(key);
    return id === undefined ? [] : [{ key, id }];
  });
}
