import type { ListedSecret, SecretStore } from "@quasit/core";

import type { StoredSecrets } from "../store/secrets/store.js";

import { seal, unseal } from "./jwe.js";

const keyName = "secrets";

// Copied, so a caller that later clears or reuses its buffer does not change the key.
function ownKeyOf(key: Uint8Array) {
  if (key.length !== 32) {
    throw new Error("The secret key is not 32 bytes");
  }
  return Buffer.from(key);
}

/** Seals the value of a secret under its name, with `key`, 32 bytes, as `sealedSecretStore` stores it and opens it. */
export function secretSealer(key: Uint8Array) {
  const ownKey = ownKeyOf(key);
  return (name: string, value: string) => seal({ name: keyName, key: ownKey }, name, value);
}

/**
 * Keeps each value sealed with `key`, 32 bytes, in `stored`, so that the database, its dumps and its backups hold no
 * value in the clear. The secret's name is the context, so a value moved under another name does not open. One that does
 * not open lists as `unreadable`.
 */
export function sealedSecretStore(stored: StoredSecrets, key: Uint8Array): SecretStore {
  const ownKey = ownKeyOf(key);
  const sealValue = secretSealer(ownKey);
  const open = async (name: string, sealed: string) =>
    (await unseal(kid => (kid === keyName ? ownKey : undefined), name, sealed)).text;
  return {
    async list() {
      const listed = (await stored.list()).map(async ({ name, value, updatedAt }): Promise<ListedSecret> => {
        const readable = (await open(name, value)) !== undefined;
        return readable ? { name, updatedAt } : { name, updatedAt, unreadable: true };
      });
      return Promise.all(listed);
    },
    async values() {
      const opened = (await stored.list()).map(async ({ name, value }) => [name, await open(name, value)] as const);
      return new Map(await Promise.all(opened));
    },
    async set(name, value) {
      await stored.set(name, await sealValue(name, value));
    },
    delete: name => stored.delete(name),
  };
}
