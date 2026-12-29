import { expect, it } from "vitest";

import { postgresKeyValueStore } from "../../../src/store/key-values/store.js";
import { applySchema } from "../../../src/store/schema.js";
import { openPool, withPostgres } from "../../support/store/database.js";

withPostgres("key-value stores that write at once", url => {
  // Each store queues its own operations, so only separate stores race. Every key but `live` stays expired, so each
  // set sweeps the keys the others are setting at the same moment, and passes over the live value they replace. The
  // live value's store runs a millisecond behind, so its sweep leaves the other keys alone.
  it("never deadlock or lose a live value when concurrent sets sweep each other's keys", async () => {
    const pool = openPool(url());
    try {
      await applySchema(pool);
      const store = (at: number) => postgresKeyValueStore(pool, () => at);
      const writers = Array.from({ length: 10 }, (_, i) => ({ key: `key-${String(i)}`, store: store(1_000_000) }));
      const live = store(999_999);
      for (let round = 0; round < 50; round++) {
        const sets = await Promise.allSettled([
          live.set("ns", "live", round),
          ...writers.map(writer => writer.store.set("ns", writer.key, round, 0)),
        ]);
        const failures = sets.flatMap(set => (set.status === "rejected" ? [set.reason as Error] : []));
        expect(failures.map(error => (error.cause as Error).message)).toEqual([]);
        expect(await live.get("ns", "live")).toEqual({ value: round });
        // A sweep may remove a key another set wrote, but not the key of the last of them to commit.
        const { rows } = await pool.query("SELECT value FROM quasit_kv WHERE key <> 'live'");
        expect(rows.length).toBeGreaterThan(0);
        expect((rows as { value: string }[]).filter(row => row.value !== String(round))).toEqual([]);
      }
    } finally {
      await pool.end();
    }
  });
});
