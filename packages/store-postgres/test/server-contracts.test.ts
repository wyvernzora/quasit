import { describe, onTestFinished } from "vitest";

import { openPostgres, postgresLeaseStore } from "@quasit/store-postgres";

import { leaseStoreContract } from "../../../test/contracts/lease-store.js";
import { runStoreContract } from "../../../test/contracts/run-store.js";
import { triggerStoreContract } from "../../../test/contracts/trigger-store.js";

import { asAdmin, limits, openPool, withPostgres } from "./database.js";

withPostgres("the stores on a Postgres server", (url, database) => {
  async function open() {
    const db = await openPostgres(url(), limits);
    onTestFinished(() => db.close());
    await asAdmin("TRUNCATE quasit_runs, quasit_run_events, quasit_trigger_states, quasit_leases", database);
    return db;
  }

  describe("postgresRunStore", () => {
    runStoreContract(async () => (await open()).runs);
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
});
