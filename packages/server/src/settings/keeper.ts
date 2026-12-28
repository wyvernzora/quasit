import type { JsonObject, KeyValueStore } from "@quasit/core";

import { emptySettings, type Settings } from "./document.js";

/**
 * Where the server keeps its settings document, in its key-value store, which it reads and writes only through the
 * stores' `lockedKeyValues`. The key-value tools refuse every namespace with a `/`, so no task can reach this entry.
 */
export const settingsEntry = { namespace: "quasit/settings", key: "document" } as const;

/** A settings document and its version: 0 until one is stored, then one more with every write. */
export interface StoredSettings extends JsonObject {
  version: number;
  settings: Settings;
}

export type SettingsKeeper = ReturnType<typeof settingsKeeper>;

/** Read and replace the settings document in `store`. Writes run one at a time. */
export function settingsKeeper(store: KeyValueStore) {
  const { namespace, key } = settingsEntry;
  let queue: Promise<unknown> = Promise.resolve();
  async function read(): Promise<StoredSettings> {
    const entry = await store.get(namespace, key);
    return entry ? (entry.value as StoredSettings) : { version: 0, settings: emptySettings() };
  }
  return {
    read,
    /**
     * Store `settings` as the next version if `version` is the one stored now, or else change nothing and resolve
     * undefined. Each write reads the version after the one before it has ended, so of two writes made on one version,
     * exactly one applies.
     */
    replace(version: number, settings: Settings): Promise<StoredSettings | undefined> {
      const writing = queue.then(async () => {
        if ((await read()).version !== version) {
          return undefined;
        }
        const stored = { version: version + 1, settings };
        await store.set(namespace, key, stored);
        return stored;
      });
      queue = writing.catch(() => undefined);
      return writing;
    },
  };
}
