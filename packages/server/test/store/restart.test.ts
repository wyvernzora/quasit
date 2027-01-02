import { expect, it } from "vitest";

import { openPostgres } from "../../src/store/open/postgres.js";
import { limits, withPostgres } from "../support/store/database.js";

withPostgres("reopening the database", url => {
  it("keeps key-value entries across close and a new open", async () => {
    const before = await openPostgres(url(), limits);
    await before.keyValues.set("flow", "seen/item-1", { at: 1 });
    await before.keyValues.set("flow", "seen/item-2", [true], 3600);
    await before.close();

    const after = await openPostgres(url(), limits);
    try {
      expect(await after.keyValues.list("flow", { prefix: "seen/", limit: 10 })).toEqual([
        { key: "seen/item-1", value: { at: 1 } },
        { key: "seen/item-2", value: [true] },
      ]);
    } finally {
      await after.close();
    }
  });
});
