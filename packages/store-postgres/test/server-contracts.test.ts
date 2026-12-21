import { describe, onTestFinished } from "vitest";

import { openPostgres } from "@quasit/store-postgres";

import { runStoreContract } from "../../../test/contracts/run-store.js";
import { triggerStoreContract } from "../../../test/contracts/trigger-store.js";

import { asAdmin, limits, withPostgres } from "./database.js";

withPostgres("the stores on a Postgres server", (url, database) => {
  async function open() {
    const db = await openPostgres(url(), limits);
    onTestFinished(() => db.close());
    await asAdmin("TRUNCATE quasit_runs, quasit_run_events, quasit_trigger_states", database);
    return db;
  }

  describe("postgresRunStore", () => {
    runStoreContract(async () => (await open()).runs);
  });

  describe("postgresTriggerStore", () => {
    triggerStoreContract(async () => (await open()).triggers);
  });
});
