import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import type { ObjectId } from "../../../../src/saved/identity/ids.js";
import { acquirePin, readPin, releasePin, removeExpiredPins } from "../../../../src/store/saved/validation/pins.js";
import { withPostgres } from "../../../support/store/database.js";
import { inTransaction } from "../fixture.js";

import {
  acquire,
  acquired,
  collect,
  count,
  lifetimeMs,
  pinOf,
  pinTables,
  reviewPin,
  startedBehind,
  testPin,
} from "./fixture.js";

const foreignKey = "23503";
const raceTimeout = 30_000;

withPostgres("the pins of selected snapshots", url => {
  it(
    "refuse as stale a snapshot that a collector is deleting",
    async () => {
      const { session, observer: collector } = await pinTables(url());
      await collector.query("BEGIN");
      expect(await collect(collector)).toBe("deleted");
      const { result } = await startedBehind(collector, session, () => acquire(session, reviewPin));
      await collector.query("COMMIT");
      expect(await result).toEqual({ status: "stale" });
      expect(await count(session, "quasit_selection_pin")).toBe(0);
    },
    raceTimeout,
  );

  it(
    "wait for a collector that holds the workspace and has yet to delete",
    async () => {
      const { session, observer: collector } = await pinTables(url());
      await collector.query("BEGIN; SELECT FROM quasit_workspace FOR UPDATE");
      const { result } = await startedBehind(collector, session, () => acquire(session, reviewPin));
      expect(await collect(collector)).toBe("deleted");
      await collector.query("COMMIT");
      expect(await result).toEqual({ status: "stale" });
      expect(await count(session, "quasit_selection_pin")).toBe(0);
    },
    raceTimeout,
  );

  it(
    "fail the delete of a collector that comes while one is acquired",
    async () => {
      const { session, observer: collector } = await pinTables(url());
      await session.query("BEGIN");
      expect(await acquirePin(session, reviewPin, lifetimeMs)).toMatchObject({ status: "pinned" });
      const { result } = await startedBehind(session, collector, () => collect(collector));
      await session.query("COMMIT");
      expect(await result).toBe(foreignKey);
      expect(await count(session, "quasit_selection_pin")).toBe(1);
    },
    raceTimeout,
  );

  it("are two for two scopes of one snapshot, each of which holds it alone", async () => {
    const { session } = await pinTables(url());
    const review = await acquired(session, reviewPin);
    const test = await acquired(session, testPin);
    expect(await readPin(session, review)).toEqual(reviewPin);
    expect(await readPin(session, test)).toEqual(testPin);
    await releasePin(session, review);
    expect(await readPin(session, review)).toBeUndefined();
    expect(await readPin(session, test)).toEqual(testPin);
    expect(await collect(session)).toBe(foreignKey);
    await releasePin(session, test);
    expect(await collect(session)).toBe("deleted");
  });

  it("answer nothing from the time they expire, and hold nothing once the expired are removed", async () => {
    const { session } = await pinTables(url());
    const pinId = await acquired(session, reviewPin);
    const lasting = await acquired(session, testPin);
    // The pin expires after the transaction began, whose own time stays before that.
    await inTransaction(session, async () => {
      await session.query("UPDATE quasit_selection_pin SET expires_at = clock_timestamp() WHERE id = $1", [pinId]);
      expect(await readPin(session, pinId)).toBeUndefined();
      await removeExpiredPins(session);
    });
    expect(await count(session, "quasit_selection_pin")).toBe(1);
    expect(await readPin(session, lasting)).toEqual(testPin);
    await session.query("UPDATE quasit_selection_pin SET expires_at = now()");
    await removeExpiredPins(session);
    expect(await collect(session)).toBe("deleted");
  });

  it.each(["quasit_workspace", "quasit_snapshot"])(
    "last for their whole lifetime after a wait for %s",
    async table => {
      const { session, observer: holder } = await pinTables(url());
      await holder.query(`BEGIN; SELECT FROM ${table} FOR UPDATE`);
      const { result } = await startedBehind(holder, session, () => acquired(session, reviewPin));
      const { rows } = await holder.query<{ released: string }>("SELECT clock_timestamp()::text AS released");
      await holder.query("COMMIT");
      await result;
      const sql = `SELECT expires_at - interval '1 hour' BETWEEN $1::timestamptz AND clock_timestamp() AS "isWhole"
        FROM quasit_selection_pin`;
      expect((await session.query(sql, [rows[0]?.released])).rows).toEqual([{ isWhole: true }]);
    },
    raceTimeout,
  );

  it("can be released again, and answer nothing for an unknown ID", async () => {
    const { session } = await pinTables(url());
    const other = await acquired(session, reviewPin);
    const pinId = await acquired(session, testPin);
    await releasePin(session, pinId);
    await releasePin(session, pinId);
    await releasePin(session, "unknown");
    expect(await readPin(session, "unknown")).toBeUndefined();
    expect(await readPin(session, other)).toEqual(reviewPin);
  });

  it.each(["scope = 'save'", "root_task = NULL", "scope = 'review'", "scope = 'review', root_task = NULL"])(
    "reject when what is stored cannot be read: %s",
    async damage => {
      const { session } = await pinTables(url());
      const pinId = await acquired(session, testPin);
      const update = `UPDATE quasit_selection_pin SET ${damage}`;
      await expect(session.query(update)).rejects.toMatchObject({ constraint: "quasit_selection_pin_scope" });
      await session.query("ALTER TABLE quasit_selection_pin DROP CONSTRAINT quasit_selection_pin_scope");
      await session.query(update);
      await expect(readPin(session, pinId)).rejects.toMatchObject({ code: codes.internal });
    },
  );

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])("refuse a lifetime of %d", async lifetime => {
    const { session } = await pinTables(url());
    await expect(acquirePin(session, reviewPin, lifetime)).rejects.toMatchObject({ code: codes.invalid });
  });

  const lone = "\ud800";
  const { request } = testPin;

  it.each([
    ["actor", { ...testPin, actor: lone }],
    ["snapshot", { ...testPin, request: { ...request, snapshotId: lone } }],
    ["context", { ...testPin, request: { ...request, contextId: lone } }],
    ["root", pinOf({ kind: "test", root: lone as ObjectId })],
    ["case", pinOf({ kind: "test", root: "task-a" as ObjectId, caseId: lone })],
  ])("refuse a pin whose %s would not be stored as it was given", async (_, pin) => {
    const { session } = await pinTables(url());
    await expect(acquire(session, pin)).rejects.toMatchObject({ code: codes.invalid });
  });

  it("refuse the ID of a pin that is no text a pin can have", async () => {
    const { session } = await pinTables(url());
    await expect(readPin(session, lone)).rejects.toMatchObject({ code: codes.invalid });
    await expect(releasePin(session, lone)).rejects.toMatchObject({ code: codes.invalid });
  });
});
