import type { SecretStore } from "./secret-store.js";

/** Lost when the process ends, and kept in the clear. Reads time only from `now`, milliseconds since the Unix epoch. */
export function inMemorySecretStore(now: () => number = Date.now): SecretStore {
  const secrets = new Map<string, { readonly value: string; readonly updatedAt: number }>();
  return {
    list() {
      const sorted = [...secrets].sort(([a], [b]) => (a < b ? -1 : 1));
      return Promise.resolve(sorted.map(([name, { updatedAt }]) => ({ name, updatedAt })));
    },
    values() {
      return Promise.resolve(new Map([...secrets].map(([name, { value }]) => [name, value])));
    },
    set(name, value) {
      secrets.set(name, { value, updatedAt: now() });
      return Promise.resolve();
    },
    delete(name) {
      secrets.delete(name);
      return Promise.resolve();
    },
  };
}
