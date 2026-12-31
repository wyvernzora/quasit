import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import type { Queryable } from "../../../src/store/queryable.js";
import { initializeInstallation, openInstallation } from "../../../src/store/saved/bootstrap.js";
import { withPostgres } from "../../support/store/database.js";

import { contents, digests, initialize, inTransaction, savedTables } from "./fixture.js";

/** One of each kind that shows that something was saved: its name, its table and its values. */
const records = [
  ["task version", "quasit_task_version", "('a1', 'task a', 'a', 'typescript', '', 'digest a1')"],
  ["case version", "quasit_case_version", "('x1', 'case x', 'task a', '', 'digest x1')"],
  ["snapshot", "quasit_snapshot", "('left', 'digest left')"],
  ["settings version", "quasit_settings_version", "('left', '', 'digest left')"],
];

withPostgres("the start of a saved installation", url => {
  it("does not start again once the head is lost", async () => {
    const { session, observer } = await savedTables(url());
    const { live } = await initialize(session);
    await session.query("DELETE FROM quasit_workspace");
    const left = await contents(observer);
    const reopened = await Promise.allSettled([openInstallation(observer)]);
    const again = await Promise.allSettled([initialize(session)]);
    expect(await contents(observer)).toEqual(left);
    expect((await observer.query("SELECT id FROM quasit_activation")).rows).toEqual([{ id: live.activationId }]);
    const damaged = { code: codes.invalid, message: "The saved installation is damaged: it has records and no head" };
    expect([...reopened, ...again]).toMatchObject([
      { status: "rejected", reason: damaged },
      { status: "rejected", reason: damaged },
    ]);
  });

  it.each(records)("does not happen beside a %s that is there without a head", async (_, table, values) => {
    const { session, observer } = await savedTables(url());
    await session.query(`INSERT INTO ${table} VALUES ${values}`);
    const left = await contents(observer);
    await expect(openInstallation(observer)).rejects.toMatchObject({ code: codes.invalid });
    await expect(initialize(session)).rejects.toMatchObject({ code: codes.invalid });
    expect(await contents(observer)).toEqual(left);
  });

  it.each(records)("waits for a %s that is being saved, and then does not happen", async (_, table, values) => {
    const { session, observer } = await savedTables(url());
    await observer.query(`BEGIN; LOCK TABLE ${table} IN SHARE MODE`);
    await observer.query(`INSERT INTO ${table} VALUES ${values}`);
    const saved = await contents(observer);
    const [backend] = (await session.query("SELECT pg_backend_pid() AS pid")).rows as { pid: number }[];
    const started = Promise.allSettled([initialize(session)]);
    const waits = "SELECT FROM pg_locks WHERE pid = $1 AND NOT granted";
    await expect.poll(async () => (await observer.query(waits, [backend?.pid])).rowCount, { timeout: 4_000 }).toBe(1);
    await observer.query("COMMIT");
    expect(await started).toMatchObject([{ status: "rejected", reason: { code: codes.invalid } }]);
    expect(await contents(observer)).toEqual(saved);
  });

  it.each(["REPEATABLE READ", "SERIALIZABLE"])("does not happen at %s, which could miss what is left", async level => {
    const { session, observer } = await savedTables(url());
    await session.query(`BEGIN ISOLATION LEVEL ${level}`);
    expect(await openInstallation(session)).toBeUndefined();
    await initialize(observer);
    await observer.query("DELETE FROM quasit_workspace; DELETE FROM quasit_activation; DELETE FROM quasit_validation");
    const left = await contents(observer);
    await expect(initializeInstallation(session, digests)).rejects.toMatchObject({
      code: codes.invalid,
      message: "An installation is initialized in a read committed transaction only",
    });
    await session.query("COMMIT");
    expect(await contents(observer)).toEqual(left);
  });

  it("leaves nothing when it fails before the head, and then starts once", async () => {
    const { session, observer } = await savedTables(url());
    const failing: Queryable = {
      query: (text, values) =>
        text.includes("INTO quasit_workspace") ? Promise.reject(new Error("no head")) : session.query(text, values),
    };
    const failed = inTransaction(session, async () => {
      await expect(initializeInstallation(failing, digests)).rejects.toMatchObject({ cause: { message: "no head" } });
      expect((await session.query("SELECT FROM quasit_activation")).rowCount).toBe(1);
      throw new Error("rolled back");
    });
    await expect(failed).rejects.toThrow("rolled back");
    expect(await contents(observer)).toEqual([]);
    expect(await openInstallation(observer)).toBeUndefined();
    // Without a transaction, every statement would stay on its own.
    await expect(initializeInstallation(session, digests)).rejects.toMatchObject({ code: codes.unavailable });
    expect(await contents(observer)).toEqual([]);
    const installation = await initialize(session);
    expect(await openInstallation(observer)).toEqual(installation);
  });

  it("is one empty set that is both the draft and live, and happens once", async () => {
    const { session, observer } = await savedTables(url());
    const [first, second] = await Promise.allSettled([initialize(session), initialize(observer)]);
    const outcomes = [first, second].toSorted((a, b) => a.status.localeCompare(b.status));
    expect(outcomes).toMatchObject([
      { status: "fulfilled" },
      { status: "rejected", reason: { code: codes.invalid, message: "The installation is already initialized" } },
    ]);
    const started = await contents(observer);
    const installation = await openInstallation(observer);
    expect(outcomes[0]).toMatchObject({ value: installation });
    expect(installation?.draftSnapshotId).toBe(installation?.live.snapshotId);
    await expect(initialize(session)).rejects.toMatchObject({ code: codes.invalid });
    expect(await openInstallation(session)).toEqual(installation);
    expect(await contents(observer)).toEqual(started);
    // No task, no case, and settings that say nothing and so enable nothing.
    expect(started.map(row => (row as { table: string }).table)).toEqual([
      "quasit_activation",
      "quasit_settings_version",
      "quasit_snapshot",
      "quasit_validation",
      "quasit_workspace",
    ]);
    const settings = await observer.query("SELECT octet_length(policy) AS size, digest FROM quasit_settings_version");
    expect(settings.rows).toEqual([{ size: 0, digest: digests.settings }]);
  });
});
