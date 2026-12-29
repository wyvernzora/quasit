import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

const upsertSecret = `INSERT INTO quasit_secrets (name, value, updated_at) VALUES ($1, $2, $3)
ON CONFLICT (name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`;

/** One string by name. What it means is the caller's matter, and so is keeping it from being a secret in the clear. */
export interface StoredSecret {
  readonly name: string;
  readonly value: string;
  /** Milliseconds since the Unix epoch. */
  readonly updatedAt: number;
}

export interface StoredSecrets {
  /** Every row, in code point order of its name. */
  list(): Promise<StoredSecret[]>;
  /** Store the string under the name, replacing any earlier one. */
  set(name: string, value: string): Promise<void>;
  /** Remove the name. A name that holds nothing is not an error. */
  delete(name: string): Promise<void>;
}

/** Keeps the strings as Postgres keeps text, sealing none. Reads time only from `now`. */
export function postgresSecretStore(db: Queryable, now: () => number = Date.now): StoredSecrets {
  return {
    async list() {
      const listing = 'SELECT name, value, updated_at AS "updatedAt" FROM quasit_secrets ORDER BY name COLLATE "C"';
      const { rows } = await guarded(db.query(listing));
      return rows as StoredSecret[];
    },
    async set(name, value) {
      await guarded(db.query(upsertSecret, [name, value, now()]));
    },
    async delete(name) {
      await guarded(db.query("DELETE FROM quasit_secrets WHERE name = $1", [name]));
    },
  };
}
