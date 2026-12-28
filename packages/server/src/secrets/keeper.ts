import type { Secrets } from "@quasit/connections";
import type { SecretStore } from "@quasit/core";

import { oneAtATime } from "../server/one-at-a-time.js";

export type SecretKeeper = Awaited<ReturnType<typeof secretKeeper>>;

/**
 * The secrets of `store`, read once at start-up and then kept up to date by each write through this keeper, so that a
 * connection is built from them without waiting on the store. One server holds the database, so nothing else writes
 * them. Writes run one at a time, so the values held follow the order the store applied them in. Without a store,
 * every name answers `secrets_off`.
 */
export async function secretKeeper(store: SecretStore | undefined) {
  const held = (await store?.values()) ?? new Map<string, string | undefined>();
  const queue = oneAtATime();
  const lookup: Secrets = name => {
    if (!store) {
      return "secrets_off";
    }
    if (!held.has(name)) {
      return "secret_missing";
    }
    const value = held.get(name);
    return value === undefined ? "secret_unreadable" : { value };
  };
  return {
    lookup,
    /**
     * The store the routes list and write through this keeper, or undefined when the server keeps no secrets. It holds
     * no way to read a value.
     */
    store: store && {
      list: () => store.list(),
      set: (name: string, value: string) =>
        queue.run(async () => {
          await store.set(name, value);
          held.set(name, value);
        }),
      delete: (name: string) =>
        queue.run(async () => {
          await store.delete(name);
          held.delete(name);
        }),
    },
  };
}
