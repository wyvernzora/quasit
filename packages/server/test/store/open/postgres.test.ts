import { expect, it } from "vitest";

import { openPostgres } from "../../../src/store/open/postgres.js";
import { asAdmin, limits, withPostgres } from "../../support/store/database.js";

withPostgres("concurrent opens on a fresh database", (url, database) => {
  it("admits exactly one and leaves the schema intact", async () => {
    const opens = await Promise.allSettled(Array.from({ length: 6 }, () => openPostgres(url(), limits)));
    const opened = opens.flatMap(result => (result.status === "fulfilled" ? [result.value] : []));
    expect(opened).toHaveLength(1);
    // Racing schema statements can also fail, so check that the lock refused every other open.
    const refused = opens.flatMap(result => (result.status === "rejected" ? [result.reason as Error] : []));
    expect(refused.map(error => error.message)).toEqual(Array(5).fill("Another server is using the database"));
    const [db] = opened;
    if (!db) {
      return;
    }
    try {
      const tables = "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename";
      expect((await asAdmin(tables, database)).rows).toEqual([
        { tablename: "quasit_kv" },
        { tablename: "quasit_lease_acquisitions" },
        { tablename: "quasit_model_spend" },
        { tablename: "quasit_run_cancellation" },
        { tablename: "quasit_run_interruption" },
        { tablename: "quasit_run_wait" },
        { tablename: "quasit_secrets" },
      ]);
      await db.keyValues.set("flow", "schedule", { polledAt: 3 });
      expect(await db.keyValues.get("flow", "schedule")).toEqual({ value: { polledAt: 3 } });
    } finally {
      await db.close();
    }
  });
});
