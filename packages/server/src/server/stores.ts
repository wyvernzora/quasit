import {
  codes,
  inMemoryKeyValueStore,
  inMemoryLeaseStore,
  type KeyValueStore,
  inMemoryRunStore,
  inMemorySecretStore,
  inMemoryTriggerStore,
  type LeaseStore,
  QuasitError,
  type RunStore,
  type SecretStore,
  type TriggerStore,
} from "@quasit/core";

import { openPostgres } from "../store/open/postgres.js";
import { sealedSecretStore } from "../sealing/secret-store.js";
import { encryptionKey } from "../secrets/encryption-key.js";

import type { ServerHost } from "./host.js";
import { stage } from "./stages.js";

/** Where run history is kept, as the ready line names it. */
export type History = "postgres" | "memory";

/**
 * Where start-up keeps history: in memory, or in the database that `url` names, which keeps secrets only with `key`.
 * The URL and the key are secrets.
 */
export type HistoryChoice =
  | { readonly history: "memory" }
  | { readonly history: "postgres"; readonly url: string; readonly key: Buffer | undefined };

export interface ServerStores {
  readonly history: History;
  readonly runs: RunStore;
  readonly triggers: TriggerStore;
  /** Leases, which the `lease/claim` and `lease/release` tools keep. */
  readonly leases: LeaseStore;
  /** Key-value entries, which the `kv/*` tools keep. */
  readonly keyValues: KeyValueStore;
  /**
   * The same entries, for the deployed commit, which only the server that holds the database's lock may write. With a
   * database they run on the lock session, so a server that has lost it writes nothing. In memory, `keyValues`.
   */
  readonly lockedKeyValues: KeyValueStore;
  /** The secrets connections send: in memory, in the database with a key, and none in a database without one. */
  readonly secrets: SecretStore | undefined;
  /** Resolves if the database's lock connection is lost before `close()`. Never resolves without one, never rejects. */
  readonly lost: Promise<void>;
  /** Closes the database, if there is one. */
  close(): Promise<void>;
}

/**
 * A non-empty `DATABASE_URL` keeps history in Postgres and `memory` keeps it in memory. A start with neither or with
 * both is refused, so the server never keeps history somewhere its operator did not choose. `env` is read here only, so
 * a later change to it cannot change the choice. With a database, the host's encryption key is checked here too; in
 * memory it is not read.
 */
export function historyOf(host: ServerHost): HistoryChoice {
  const url = host.env.DATABASE_URL;
  if (url && host.memory) {
    throw new QuasitError(codes.invalid, "DATABASE_URL and --memory both choose where run history is kept: give one");
  }
  if (!url && !host.memory) {
    throw new QuasitError(
      codes.invalid,
      "Set DATABASE_URL to keep run history in Postgres, or pass --memory to keep it in memory until the server stops",
    );
  }
  return url ? { history: "postgres", url, key: encryptionKey(host.encryptionKey) } : { history: "memory" };
}

/**
 * Open the stores that `historyOf` chose, for run history, trigger state, leases and key-value entries. A trigger store the host passes is
 * used either way. No failure here quotes the URL.
 */
export async function openStores(choice: HistoryChoice, triggers: TriggerStore | undefined): Promise<ServerStores> {
  if (choice.history === "memory") {
    const keyValues = inMemoryKeyValueStore();
    return {
      history: "memory",
      runs: inMemoryRunStore(),
      triggers: triggers ?? inMemoryTriggerStore(),
      leases: inMemoryLeaseStore(),
      keyValues,
      lockedKeyValues: keyValues,
      secrets: inMemorySecretStore(),
      lost: new Promise<void>(() => undefined),
      close: () => Promise.resolve(),
    };
  }
  const db = await stage("The database could not be opened", () => openPostgres(choice.url));
  return {
    history: "postgres",
    runs: db.runs,
    triggers: triggers ?? db.triggers,
    leases: db.leases,
    keyValues: db.keyValues,
    lockedKeyValues: db.lockedKeyValues,
    secrets: choice.key && sealedSecretStore(db.secrets, choice.key),
    lost: db.lost,
    close: () => db.close(),
  };
}
