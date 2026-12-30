import type { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";

import { codes } from "@quasit/core";

import { postgresInterruptionStore } from "../../../src/store/interruptions/store.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { applySchema } from "../../../src/store/schema.js";
import { openPool, withPostgres } from "../../support/store/database.js";

const insert = "INSERT INTO quasit_run_interruption (run_id, detected_at, position, path, count) VALUES ";

withPostgres("postgresInterruptionStore", url => {
  let pool: Pool;

  beforeAll(async () => {
    pool = openPool(url());
    await applySchema(pool);
  });

  afterAll(() => pool.end());

  it("reads the mark of the run asked for, also after the schema was applied again", async () => {
    await pool.query(`${insert} ('one', 1700000000123, 3, '0/0', 2), ('two', 5, 1, '0', 1)`);
    await applySchema(pool);
    const store = postgresInterruptionStore(pool);
    expect(await store.read("one")).toEqual({ detectedAt: 1_700_000_000_123, position: 3, path: "0/0", count: 2 });
    expect(await store.read("three")).toBeUndefined();
  });

  it.each([
    ["the position of the discovery", "('refused', 5, 0, '0', 1)"],
    ["no unanswered call", "('refused', 5, 1, '0', 0)"],
  ])("holds no mark with %s", async (_, row) => {
    await expect(pool.query(insert + row)).rejects.toMatchObject({ code: "23514" });
  });
});

it("fails as unavailable with a fixed message that does not quote the database", async () => {
  const failing: Queryable = { query: () => Promise.reject(new Error("refused by host")) };
  const read = postgresInterruptionStore(failing).read("one");
  await expect(read).rejects.toMatchObject({ code: codes.unavailable, message: "Database request failed" });
});
