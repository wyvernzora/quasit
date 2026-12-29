import { expect, it } from "vitest";

import { postgresLeaseStore } from "../../../src/store/leases/store.js";
import { applySchema } from "../../../src/store/schema.js";
import { openPool, withPostgres } from "../../support/store/database.js";

withPostgres("lease stores that share a database", url => {
  // Each store queues its own claims, so only stores on other connections can race one another.
  it("never let two stores win the same key when they claim the same keys in the same order", async () => {
    const first = openPool(url());
    const pools = [first, openPool(url())];
    try {
      await applySchema(first);
      const stores = pools.flatMap(pool => [postgresLeaseStore(pool), postgresLeaseStore(pool)]);
      for (let round = 0; round < 100; round++) {
        const keys = Array.from({ length: 20 }, (_, i) => `round-${String(round)}-key-${String(i)}`);
        const claims = await Promise.all(stores.map(store => store.claim(keys, 60, 20)));
        const wins = keys.map((_, i) => claims.filter(result => result[i]).length);
        expect(wins.filter(count => count > 1)).toEqual([]);
      }
    } finally {
      await Promise.all(pools.map(pool => pool.end()));
    }
  });
});
