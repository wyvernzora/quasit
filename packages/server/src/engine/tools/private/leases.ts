import { randomUUID } from "node:crypto";

import { codes, inMemoryLeaseStore, type LeaseStore, QuasitError } from "@quasit/core";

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

/** The operation being applied. Its record is there from the start when it is read back, else the store writes it. */
export interface Turn {
  readonly at: number;
  record: LeaseRecord;
}

/**
 * A lease store that tells the wins of a key apart. A release ends only the wins it names, so one that is read back
 * after its key was won again leaves the new holder alone. It must be called for one turn at a time.
 */
export function namedLeaseStore(turn: () => Turn): LeaseStore {
  const store = inMemoryLeaseStore(() => turn().at);
  const held = new Map<string, string>();
  return {
    async claim(keys, ttlSeconds, limit) {
      const { at, record } = turn();
      const won = await store.claim(keys, ttlSeconds, limit);
      const wins = keys.filter((_key, position) => won[position]);
      const ids = idsFor(wins, record.acquired);
      const expiresAt = at + ttlSeconds * 1000;
      const acquired = keys.flatMap((key, position) => {
        const id = won[position] ? ids.get(key) : undefined;
        return id === undefined ? [] : [{ key, id, expiresAt, position }];
      });
      if (acquired.length < wins.length) {
        // The store holds what it just won, and a claim that rejects must not.
        await store.release(wins);
        throw new QuasitError(codes.internal, "A claim that was read back won a key its record does not name");
      }
      for (const { key, id } of acquired) {
        held.set(key, id);
      }
      turn().record = { acquired };
      return won;
    },
    async release(keys) {
      const released = turn().record.released ?? namesOf(keys, held);
      const named = new Map(released.map(({ key, id }) => [key, id]));
      // A key nobody holds still goes to the store, which refuses one that is not valid text.
      const freed = keys.filter(key => !held.has(key) || held.get(key) === named.get(key));
      await store.release(freed);
      for (const key of freed) {
        held.delete(key);
      }
      turn().record = { released };
    },
  };
}

/** New ids for a claim without a record, else the recorded ones: a new id would not match the releases that follow. */
function idsFor(wins: readonly string[], recorded: readonly LeaseName[] | undefined): ReadonlyMap<string, string> {
  return new Map(recorded?.map(({ key, id }) => [key, id]) ?? wins.map(key => [key, randomUUID()]));
}

function namesOf(keys: readonly string[], held: ReadonlyMap<string, string>): LeaseName[] {
  return [...new Set(keys)].flatMap(key => {
    const id = held.get(key);
    return id === undefined ? [] : [{ key, id }];
  });
}
