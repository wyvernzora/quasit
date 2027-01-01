import type { KeyValueStore } from "@quasit/core";

import { oneAtATime } from "../server/one-at-a-time.js";

/**
 * Where the server keeps the model tokens its runs spent, in its key-value store, which it reads and writes only
 * through the stores' `lockedKeyValues`. The key-value tools refuse every namespace with a `/`, so no task can reach
 * these entries.
 */
export const tokensNamespace = "quasit/tokens";

/** How long an hour's entry is kept after its last count, so that old hours expire by the store's own expiry. */
export const tokensTtlSeconds = 40 * 24 * 60 * 60;

export const hourMs = 3_600_000;

/** The most whole UTC hours that are told at once: eight days, which hold today and the six days before in any zone. */
export const tokenHours = 192;

/** Where that many hours begin and end, of which the last one holds `now`. */
export function toldHours(now: number) {
  const to = (Math.floor(now / hourMs) + 1) * hourMs;
  return { from: to - tokenHours * hourMs, to };
}

export type TokensKeeper = ReturnType<typeof tokensKeeper>;

/**
 * Count tokens in `store`, one entry per whole UTC hour, keyed by the hour's start, its value an object from task name
 * to tokens. A stored value is read with `Object.entries`, which yields a key such as `__proto__` as an own key like
 * any other, since JSON text parses to own properties, and a count is written with `Object.fromEntries`, so no task
 * name ever reaches a prototype.
 */
export function tokensKeeper(store: KeyValueStore) {
  const queue = oneAtATime();
  return {
    /**
     * Add `tokens` to the task's count in the hour holding `at`. Counts run one at a time, each a read of the hour, the
     * addition and the write, so two counts at once both land.
     */
    add(at: number, task: string, tokens: number) {
      const key = new Date(Math.floor(at / hourMs) * hourMs).toISOString();
      return queue.run(async () => {
        const entry = await store.get(tokensNamespace, key);
        const counts = new Map(Object.entries((entry?.value ?? {}) as Record<string, number>));
        counts.set(task, (counts.get(task) ?? 0) + tokens);
        await store.set(tokensNamespace, key, Object.fromEntries(counts), tokensTtlSeconds);
      });
    },
    /** Each hour with a count that starts at or after `from` and before `to`, oldest first. */
    hours: async (from: number, to: number) => {
      const after = new Date(from - 1).toISOString();
      const entries = await store.list(tokensNamespace, { after, limit: (to - from) / hourMs });
      return entries
        .filter(({ key }) => Date.parse(key) < to)
        .map(({ key, value }) => ({ from: key, tokens: value as Record<string, number> }));
    },
  };
}
