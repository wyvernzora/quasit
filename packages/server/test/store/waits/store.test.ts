import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

import { codes } from "@quasit/core";

import {
  endRunOfWait,
  endWait,
  type NewWait,
  readWait,
  readWaitsOfRun,
  waitsTable,
  writeWait,
} from "../../../src/store/waits/store.js";
import { openPool, withPostgres } from "../../support/store/database.js";

const began: NewWait = {
  id: "wait 1",
  runId: "one",
  path: "0/2",
  position: 5,
  kind: "approval",
  beganAt: 1_700_000_000_123,
  dueAt: 1_700_000_600_123,
};
const open = { ...began, outcome: null, endedAt: null, runEnd: null, actor: null, answer: null, resumedAt: null };
const approval = {
  outcome: "approved",
  endedAt: 1_700_000_000_456,
  answered: { actor: "ada", answer: "sealed" },
} as const;
const approved = { ...open, outcome: "approved", endedAt: 1_700_000_000_456, actor: "ada", answer: "sealed" };

withPostgres("the waits of runs", url => {
  let pool: Pool;

  beforeAll(async () => {
    pool = openPool(url());
    await pool.query(waitsTable);
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE quasit_run_wait");
    await writeWait(pool, began);
  });

  afterAll(() => pool.end());

  it("reads a wait back whole, and none under another ID", async () => {
    expect(await readWait(pool, "wait 1")).toEqual(open);
    expect(await readWait(pool, "wait 2")).toBeUndefined();
  });

  it("reads the waits of one run as they began, and by position those that began at once", async () => {
    await writeWait(pool, { ...began, id: "wait 3", path: "0/5", position: 2, beganAt: began.beganAt + 1 });
    await writeWait(pool, { ...began, id: "wait 2", path: "0/4", position: 3 });
    await writeWait(pool, { ...began, id: "of another", runId: "two" });
    expect((await readWaitsOfRun(pool, "one")).map(({ id }) => id)).toEqual(["wait 2", "wait 1", "wait 3"]);
  });

  it("ends a wait once, and a second end changes nothing", async () => {
    expect(await endWait(pool, "wait 1", approval)).toEqual(approved);
    expect(await endWait(pool, "wait 1", { outcome: "expired", endedAt: 9 })).toBeUndefined();
    expect(await readWait(pool, "wait 1")).toEqual(approved);
  });

  it("ends a wait that nobody answered without an actor", async () => {
    expect(await endWait(pool, "wait 1", { outcome: "expired", endedAt: 9 })).toEqual({
      ...open,
      outcome: "expired",
      endedAt: 9,
    });
  });

  it("keeps the outcome when the run ends after it, and the first reason of that", async () => {
    await endWait(pool, "wait 1", approval);
    await endRunOfWait(pool, "wait 1", "cancelled");
    await endRunOfWait(pool, "wait 1", "other");
    expect(await readWait(pool, "wait 1")).toEqual({ ...approved, runEnd: "cancelled" });
  });

  it("does not end a wait whose run has ended", async () => {
    await endRunOfWait(pool, "wait 1", "engine_changed");
    expect(await endWait(pool, "wait 1", approval)).toBeUndefined();
    expect(await readWait(pool, "wait 1")).toEqual({ ...open, runEnd: "engine_changed" });
  });

  it.each([
    ["an outcome without its time", "outcome = 'reached'"],
    ["an actor without an answer", "actor = 'ada'"],
  ])("holds no wait with %s", async (_, change) => {
    await expect(pool.query(`UPDATE quasit_run_wait SET ${change}`)).rejects.toMatchObject({ code: "23514" });
  });

  it.each([
    { actor: "\ud800", answer: "sealed" },
    { actor: "ada", answer: "\ud800" },
  ])("refuses %o, which the database would not keep as it is", async answered => {
    await expect(endWait(pool, "wait 1", { ...approval, answered })).rejects.toMatchObject({ code: codes.invalid });
  });
});
