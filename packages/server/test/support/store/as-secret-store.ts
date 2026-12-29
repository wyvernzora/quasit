import type { SecretStore } from "@quasit/core";

import type { StoredSecrets } from "../../../src/store/secrets/store.js";

/** The plain strings as the values themselves, so that the contract of a secret store can check how they are kept. */
export const asSecretStore = (stored: StoredSecrets): SecretStore => ({
  ...stored,
  list: async () => (await stored.list()).map(({ name, updatedAt }) => ({ name, updatedAt })),
  values: async () => new Map((await stored.list()).map(({ name, value }) => [name, value])),
});
