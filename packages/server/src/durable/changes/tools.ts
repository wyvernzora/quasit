import type { Json, JsonObject } from "@quasit/core";

import { deleteContract, setContract } from "../../engine/tools/key-value-contracts.js";
import { readableEntryText, refuseLargeValue } from "../../engine/tools/key-value.js";
import {
  claimContract,
  claimedValue,
  type LeaseEntry,
  readableLeaseKeys,
  releaseContract,
} from "../../engine/tools/lease.js";
import { validText } from "../../store/failure.js";
import { deleteLockedEntry, type EntryName, lockEntry, setLockedEntry } from "../../store/key-values/change.js";
import { claimLeases, type LeaseAcquisition, lockLeases, releaseLeases } from "../../store/leases/acquisition.js";
import type { Queryable } from "../../store/queryable.js";

export interface Changed {
  readonly output: JsonObject;
  readonly won?: readonly LeaseAcquisition[];
  readonly released?: readonly LeaseAcquisition[];
}

export interface Change {
  /** Wait for all that the change needs, that is for these leases of the run too. It changes nothing yet. */
  readonly lock: (db: Queryable, held: readonly LeaseAcquisition[]) => Promise<void>;
  /** Make the change. It waits for nothing. */
  readonly apply: (db: Queryable, held: readonly LeaseAcquisition[]) => Promise<Changed>;
}

const keysOf = (leases: readonly { readonly key: string }[]) => leases.map(({ key }) => key);

/** Leases first, as everywhere, so that no two changes can wait for each other. */
const lockHeldThenEntry = (entry: EntryName) => async (db: Queryable, held: readonly LeaseAcquisition[]) => {
  await lockLeases(db, keysOf(held));
  await readableEntryText(lockEntry(db, entry));
};

function setting(input: JsonObject): Change {
  const { value, ttlSeconds, ...entry } = input as unknown as EntryName & { value: Json; ttlSeconds?: number };
  refuseLargeValue(value);
  return {
    lock: lockHeldThenEntry(entry),
    apply: async db => {
      await setLockedEntry(db, entry, value, ttlSeconds);
      return { output: {} };
    },
  };
}

function deleting(input: JsonObject): Change {
  const entry = input as unknown as EntryName;
  return {
    lock: lockHeldThenEntry(entry),
    apply: async db => {
      await deleteLockedEntry(db, entry);
      return { output: {} };
    },
  };
}

function claiming(input: JsonObject): Change {
  const {
    entries,
    ttlSeconds,
    limit = entries.length,
  } = input as unknown as {
    entries: readonly LeaseEntry[];
    ttlSeconds: number;
    limit?: number;
  };
  return {
    lock: (db, held) => readableLeaseKeys(lockLeases(db, [...keysOf(held), ...(limit > 0 ? keysOf(entries) : [])])),
    apply: async (db, held) => {
      // The claim reads the clock again, by which a lease that was just checked can have expired.
      const others = entries.filter(({ key }) => !keysOf(held).includes(key));
      const claimed = await readableLeaseKeys(claimLeases(db, { keys: keysOf(others), ttlSeconds, limit }));
      // Where the key came first in what the task asked for, not in what was left of it to ask the store for.
      const won = claimed.map(lease => ({ ...lease, position: keysOf(entries).indexOf(lease.key) }));
      const values = won.flatMap(({ position }) => entries.slice(position, position + 1)).map(claimedValue);
      return { output: { claimed: values }, won };
    },
  };
}

async function lockForRelease(db: Queryable, keys: readonly string[], held: readonly LeaseAcquisition[]) {
  validText(...keys);
  await lockLeases(db, keysOf(held));
}

function releasing(input: JsonObject): Change {
  const { keys } = input as unknown as { keys: readonly string[] };
  return {
    // The keys that the run does not hold do nothing, but are refused as those of any other call.
    lock: (db, held) => readableLeaseKeys(lockForRelease(db, keys, held)),
    apply: async (db, held) => {
      const released = held.filter(({ key }) => keys.includes(key));
      await releaseLeases(db, released);
      return { output: {}, released };
    },
  };
}

/** What each of the server's own tools that change something does in the transaction of its call. */
export const changingTools = [
  { contract: setContract, change: setting },
  { contract: deleteContract, change: deleting },
  { contract: claimContract, change: claiming },
  { contract: releaseContract, change: releasing },
];
