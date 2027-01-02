import type { Secrets } from "@quasit/connections";
import type { SecretStore } from "@quasit/core";

/** The secrets of `store` as they are now, so that a connection is built from them without waiting on the store. */
export async function secretLookup(store: SecretStore): Promise<Secrets> {
  const held = await store.values();
  return name => {
    if (!held.has(name)) {
      return "secret_missing";
    }
    const value = held.get(name);
    return value === undefined ? "secret_unreadable" : { value };
  };
}
