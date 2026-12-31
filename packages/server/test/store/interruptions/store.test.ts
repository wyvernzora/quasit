import type { Pool } from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { codes } from "@quasit/core";

import { postgresInterruptionStore } from "../../../src/store/interruptions/store.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { applySchema } from "../../../src/store/schema.js";
import { openPool, withPostgres } from "../../support/store/database.js";

const insert = "INSERT INTO quasit_run_interruption (run_id, detected_at, reason, position, path, count) VALUES ";

withPostgres("postgresInterruptionStore", url => {
  let pool: Pool;

  beforeAll(async () => {
    pool = openPool(url());
    await applySchema(pool);
  });

  afterAll(() => pool.end());

  it("reads the mark of the run asked for, also after the schema was applied again", async () => {
    await pool.query(`${insert} ('one', 1700000000123, 'time_refusal', 3, '0/0', 2), ('two', 5, 'timeout', 1, '0', 1)`);
    await applySchema(pool);
    const store = postgresInterruptionStore(pool);
    const mark = { detectedAt: 1_700_000_000_123, reason: "time_refusal", position: 3, path: "0/0", count: 2 };
    expect(await store.read("one")).toEqual(mark);
    expect(await store.read("three")).toBeUndefined();
  });

  it("reads the marks of many runs in one statement, by run ID, and has none for a run without one", async () => {
    await pool.query(
      `${insert} ('many 1', 7, 'ambiguous_stop', 0, '0', 1), ('many "2"', 8, 'cancellation', 2, '0/1', 3),
      ('not asked for', 9, 'timeout', 3, '0', 1)`,
    );
    const query = vi.fn((text: string, values?: unknown[]) => pool.query(text, values));
    const marks = await postgresInterruptionStore({ query }).readMany(["many 1", "unmarked", 'many "2"']);
    expect([...marks].sort()).toEqual([
      ['many "2"', { detectedAt: 8, reason: "cancellation", position: 2, path: "0/1", count: 3 }],
      ["many 1", { detectedAt: 7, reason: "ambiguous_stop", position: 0, path: "0", count: 1 }],
    ]);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a position before the discovery's", "('refused', 5, 'timeout', -1, '0', 1)"],
    ["no step that shows its reason", "('refused', 5, 'timeout', 1, '0', 0)"],
    ["a reason of another server", "('refused', 5, 'sentinel', 1, '0', 1)"],
  ])("holds no mark with %s", async (_, row) => {
    await expect(pool.query(insert + row)).rejects.toMatchObject({ code: "23514" });
  });
});

it("fails as unavailable with a fixed message that does not quote the database", async () => {
  const failing: Queryable = { query: () => Promise.reject(new Error("refused by host")) };
  const store = postgresInterruptionStore(failing);
  const unavailable = { code: codes.unavailable, message: "Database request failed" };
  await expect(store.read("one")).rejects.toMatchObject(unavailable);
  await expect(store.readMany(["one"])).rejects.toMatchObject(unavailable);
});

/** A database that notes each statement it is sent and has no marks. */
function unmarked() {
  const query = vi.fn(() => Promise.resolve({ rows: [], rowCount: 0 }));
  return { query, store: postgresInterruptionStore({ query }) };
}

it("asks nothing for the marks of no runs", async () => {
  const { query, store } = unmarked();
  expect(await store.readMany([])).toEqual(new Map());
  expect(query).not.toHaveBeenCalled();
});

it("asks once for the marks of more runs than a call takes arguments", async () => {
  const { query, store } = unmarked();
  const many = Array.from({ length: 150_000 }, (_, index) => String(index));
  await expect(store.readMany(many)).resolves.toEqual(new Map());
  expect(query).toHaveBeenCalledExactlyOnceWith(expect.any(String), [many]);
});

it.each(["a\0b", "\ud800"])("refuses %j as the ID of a run, alone or among others, and asks nothing", async id => {
  const { query, store } = unmarked();
  await expect(store.read(id)).rejects.toMatchObject({ code: codes.invalid });
  await expect(store.readMany(["one", id])).rejects.toMatchObject({ code: codes.invalid });
  expect(query).not.toHaveBeenCalled();
});
