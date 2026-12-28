/** What a poll holds: the key it was asked for, and that key's latest answer or failure. */
export interface PollState<T> {
  readonly key: string;
  readonly data?: T;
  readonly error?: string;
}

export type Outcome<T> = { readonly data: T } | { readonly error: string };

/**
 * The state once a request for `key` settles, `latest` when no request was made after it. One that a later request
 * replaced, for another key or for the same one, changes nothing, so a late answer cannot replace a newer one. A
 * failure keeps the answer before it only when that answer is for the same key.
 */
export function settle<T>(previous: PollState<T>, key: string, latest: boolean, outcome: Outcome<T>): PollState<T> {
  if (!latest) {
    return previous;
  }
  if ("data" in outcome) {
    return { key, data: outcome.data };
  }
  return previous.key === key ? { ...previous, error: outcome.error } : { key, error: outcome.error };
}

/** Whether a poll reads: with no interval, `ms` 0, once for each key; with one, only while `active`. */
export const reads = (ms: number, active: boolean) => ms === 0 || active;

/**
 * The requests of one poll. A request for the key last asked for does not start while any request for that key is in
 * flight, also one a later request replaced, unless it is forced, so answers slower than the interval are still shown
 * and no two reads of a key overlap on a tick; a request for another key, or for a key asked for again after another,
 * always starts. `end` says whether the request that ended is the latest, the only one whose answer counts.
 */
export function requestLog() {
  let latest = 0;
  let last: string | undefined;
  const pending = new Map<number, string>();
  return {
    begin(key: string, force: boolean) {
      if (!force && last === key && [...pending.values()].includes(key)) {
        return undefined;
      }
      last = key;
      pending.set(++latest, key);
      return latest;
    },
    end(request: number) {
      pending.delete(request);
      return request === latest;
    },
  };
}
