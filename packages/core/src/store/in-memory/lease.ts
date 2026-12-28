import { codes, QuasitError } from "../../errors.js";
import type { LeaseStore } from "../lease.js";

/** Refuse the keys a database text parameter would not carry unchanged, so that every adapter takes the same keys. */
function validKeys(keys: readonly string[]) {
  if (keys.some(key => !key.isWellFormed() || key.includes("\0"))) {
    throw new QuasitError(codes.invalid, "Lease key is not valid text");
  }
}

/** Lost when the process ends. `now` is the only clock it reads, in milliseconds since the Unix epoch. */
export function inMemoryLeaseStore(now: () => number = () => Date.now()): LeaseStore {
  const expiries = new Map<string, number>();
  return {
    claim(keys, ttlSeconds, limit) {
      // An executor that throws rejects, so a refused call changes nothing.
      return new Promise(resolve => {
        validKeys(keys);
        const at = now();
        for (const [key, expiry] of expiries) {
          if (expiry <= at) {
            expiries.delete(key);
          }
        }
        let won = 0;
        // Each win is recorded before the next key is tried, so a repeated key finds itself held.
        const result = keys.map(key => {
          if (won >= limit || expiries.has(key)) {
            return false;
          }
          expiries.set(key, at + ttlSeconds * 1000);
          won++;
          return true;
        });
        resolve(result);
      });
    },
    release(keys) {
      return new Promise(resolve => {
        validKeys(keys);
        for (const key of keys) {
          expiries.delete(key);
        }
        resolve();
      });
    },
  };
}
