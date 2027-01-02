import { onTestFinished } from "vitest";

import { postgresKeyValueStore } from "../../src/store/key-values/store.js";
import { applySchema } from "../../src/store/schema.js";
import { listsInCodePointOrder } from "../../../../test/contracts/key-value-store.js";
import { openPool, withPostgres } from "../support/store/database.js";

withPostgres("postgresKeyValueStore on a Postgres server", url => {
  listsInCodePointOrder(async () => {
    const pool = openPool(url());
    onTestFinished(() => pool.end());
    await applySchema(pool);
    return { store: postgresKeyValueStore(pool), advance: () => undefined };
  });
});
