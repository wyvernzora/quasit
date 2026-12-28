/**
 * Named claims that expire by themselves. Keys are opaque. A lease has no owner: it ends when its time-to-live has
 * passed or when `release` removes it, and nothing else ends it. The clock is assumed not to go backwards; if it does,
 * a lease may be held a little longer than its time-to-live, and adapters may differ.
 */
export interface LeaseStore {
  /**
   * Try the keys in order and take up to `limit` that nobody holds. The result is aligned with `keys`. A key is won when
   * no unexpired lease holds it, it was not won earlier in the same call and fewer than `limit` keys were won so far.
   * A won key is held for `ttlSeconds` from now. A lost key's lease is left as it was. The claim is atomic.
   */
  claim(keys: readonly string[], ttlSeconds: number, limit: number): Promise<boolean[]>;
  /** Give the keys back now. A key nobody holds is not an error. */
  release(keys: readonly string[]): Promise<void>;
}
