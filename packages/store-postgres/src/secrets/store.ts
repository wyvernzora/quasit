import type { ListedSecret, SecretStore } from "@quasit/core";

import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

import { seal, unseal } from "./seal.js";

const upsertSecret = `INSERT INTO quasit_secrets (name, sealed, updated_at) VALUES ($1, $2, $3)
ON CONFLICT (name) DO UPDATE SET sealed = excluded.sealed, updated_at = excluded.updated_at`;

interface SecretRow {
  readonly name: string;
  readonly sealed: Buffer;
  readonly updated_at: number;
}

/** Whether `sealed` opens with `key` under `name`. What it holds stays inside, so a listing never has a value to carry. */
const opens = (key: Uint8Array, name: string, sealed: Buffer) => unseal(key, name, sealed) !== undefined;

/**
 * Keeps each value sealed with `key`, 32 bytes for AES-256-GCM, so the database, its dumps and its backups hold no value
 * in the clear. A value that does not open with `key` lists as `unreadable`. Reads time only from `now`.
 */
export function postgresSecretStore(db: Queryable, key: Uint8Array, now: () => number = Date.now): SecretStore {
  if (key.length !== 32) {
    throw new Error("The secret key is not 32 bytes");
  }
  // Copied, so a caller that later clears or reuses its buffer does not change the key.
  const ownKey = Buffer.from(key);
  return {
    async list() {
      const listing = db.query('SELECT name, sealed, updated_at FROM quasit_secrets ORDER BY name COLLATE "C"');
      const { rows } = await guarded(listing);
      return (rows as SecretRow[]).map(({ name, sealed, updated_at: updatedAt }): ListedSecret =>
        opens(ownKey, name, sealed) ? { name, updatedAt } : { name, updatedAt, unreadable: true },
      );
    },
    async values() {
      const { rows } = await guarded(db.query("SELECT name, sealed FROM quasit_secrets"));
      return new Map((rows as SecretRow[]).map(({ name, sealed }) => [name, unseal(ownKey, name, sealed)]));
    },
    async set(name, value) {
      await guarded(db.query(upsertSecret, [name, seal(ownKey, name, value), now()]));
    },
    async delete(name) {
      await guarded(db.query("DELETE FROM quasit_secrets WHERE name = $1", [name]));
    },
  };
}
