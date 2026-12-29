import { describe, onTestFinished } from "vitest";

import { postgresKeyValueStore } from "../../src/store/key-values/store.js";
import { postgresLeaseStore } from "../../src/store/leases/store.js";
import { openPostgres } from "../../src/store/open/postgres.js";
import { postgresSecretStore } from "../../src/store/secrets/store.js";
import { keyValueStoreContract } from "../../../../test/contracts/key-value-store.js";
import { leaseStoreContract } from "../../../../test/contracts/lease-store.js";
import { readOnlyCallsContract } from "../../../../test/contracts/read-only-calls.js";
import { runStoreContract } from "../../../../test/contracts/run-store.js";
import { secretStoreContract } from "../../../../test/contracts/secret-store.js";
import { triggerStoreContract } from "../../../../test/contracts/trigger-store.js";
import { asAdmin, limits, openPool, withPostgres } from "../support/store/database.js";
import { asSecretStore } from "../support/store/as-secret-store.js";

withPostgres("the stores on a Postgres server", (url, database) => {
  async function open() {
    const db = await openPostgres(url(), limits);
    onTestFinished(() => db.close());
    await asAdmin(
      "TRUNCATE quasit_runs, quasit_run_events, quasit_trigger_states, quasit_leases, quasit_kv, quasit_secrets",
      database,
    );
    return db;
  }

  describe("postgresRunStore", () => {
    runStoreContract(async () => (await open()).runs);
  });

  describe("postgresRunStore under the engine", () => {
    readOnlyCallsContract(async () => (await open()).runs);
  });

  describe("postgresTriggerStore", () => {
    triggerStoreContract(async () => (await open()).triggers);
  });

  // On a pool of its own, so the test owns the store's clock. The database's schema comes from `openPostgres`.
  describe("postgresLeaseStore", () => {
    leaseStoreContract(async () => {
      await open();
      const pool = openPool(url());
      onTestFinished(() => pool.end());
      let clock = 1_000_000;
      return {
        store: postgresLeaseStore(pool, () => clock),
        advance(ms) {
          clock += ms;
        },
      };
    });
  });

  describe("postgresKeyValueStore", () => {
    keyValueStoreContract(async () => {
      await open();
      const pool = openPool(url());
      onTestFinished(() => pool.end());
      let clock = 1_000_000;
      return {
        store: postgresKeyValueStore(pool, () => clock),
        advance(ms) {
          clock += ms;
        },
      };
    });
  });

  describe("postgresSecretStore", () => {
    secretStoreContract(async () => {
      await open();
      const pool = openPool(url());
      onTestFinished(() => pool.end());
      let clock = 1_000_000;
      return {
        store: asSecretStore(postgresSecretStore(pool, () => clock)),
        advance(ms) {
          clock += ms;
        },
        now: () => clock,
      };
    });
  });
});
