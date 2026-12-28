import type { Json } from "../json.js";

/** One entry that `list` returns. */
export interface KeyValueEntry {
  readonly key: string;
  readonly value: Json;
}

/** Which entries of a namespace `list` returns. */
export interface KeyValueListOptions {
  /** Matched literally. Defaults to the empty string. */
  readonly prefix?: string;
  /** Only keys after this one, exclusive. */
  readonly after?: string;
  readonly limit: number;
}

/**
 * Values by namespace and key, with an optional expiry. Nothing here can serve as a lock: there is no set-if-absent,
 * compare-and-set or counter, because leases do that. Keys sort by Unicode code point in every adapter.
 */
export interface KeyValueStore {
  /** The value under the key, or `undefined` when there is none or it has expired. */
  get(namespace: string, key: string): Promise<{ value: Json } | undefined>;
  /**
   * Store the value, replacing any earlier value and expiry. With `ttlSeconds` it expires that long from now; without,
   * it never expires.
   */
  set(namespace: string, key: string, value: Json, ttlSeconds?: number): Promise<void>;
  /** Remove the key. A key that holds nothing is not an error. */
  delete(namespace: string, key: string): Promise<void>;
  /** Up to `limit` unexpired entries of the namespace whose key starts with `prefix` and sorts after `after`, in key order. */
  list(namespace: string, options: KeyValueListOptions): Promise<KeyValueEntry[]>;
}
