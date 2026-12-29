import { expect, it } from "vitest";

import { postgresRunStore } from "../../../src/store/runs/store.js";
import { applySchema } from "../../../src/store/schema.js";
import { openPool, withPostgres } from "../../support/store/database.js";

withPostgres("interrupting unfinished runs", url => {
  it("returns each unfinished run from exactly one of two instances racing", async () => {
    // Two pools without the lock stand in for two store instances over the same database.
    const pools = [openPool(url()), openPool(url())] as const;
    const first = postgresRunStore(pools[0]);
    const second = postgresRunStore(pools[1]);
    try {
      await applySchema(pools[0]);
      await first.create({ runId: "ended", task: "example", startedAt: 1 });
      await first.append("ended", { type: "ended", at: 2, status: "failed" });
      for (let round = 0; round < 5; round++) {
        const runIds = Array.from({ length: 40 }, (_, i) => `run-${String(round)}-${String(i)}`);
        await Promise.all(runIds.map(runId => first.create({ runId, task: "example", startedAt: 1 })));
        const marked = await Promise.all([first.interruptUnfinished(), second.interruptUnfinished()]);
        expect(
          marked
            .flat()
            .map(summary => summary.runId)
            .sort(),
        ).toEqual(runIds.sort());
      }
      await expect(second.append("run-0-0", { type: "ended", at: 3, status: "succeeded" })).rejects.toThrow();
      expect(await second.read("ended")).toMatchObject({ status: "failed" });
    } finally {
      await Promise.all(pools.map(pool => pool.end()));
    }
  });
});
