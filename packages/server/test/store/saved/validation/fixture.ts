import type { Client } from "pg";
import { vi } from "vitest";

import type { ObjectId } from "../../../../src/saved/identity/ids.js";
import { acquirePin, applyPinSchema, type Pin } from "../../../../src/store/saved/validation/pins.js";
import { draftTables, storeSnapshot } from "../draft/fixture.js";
import { inTransaction } from "../fixture.js";

export const lifetimeMs = 3_600_000;

export const pinOf = (scope: Pin["request"]["scope"]): Pin => ({
  request: { snapshotId: "selected", contextId: "x1", scope },
  actor: "someone@example.test",
});
export const reviewPin = pinOf({ kind: "review" });
export const testPin = pinOf({ kind: "test", root: "task-a" as ObjectId, caseId: "case-1" });

/** An installation with a snapshot `selected`, which nothing references. */
export async function pinTables(url: string) {
  const { session, observer } = await draftTables(url);
  await applyPinSchema(session);
  await storeSnapshot(session, "selected", {});
  return { session, observer };
}

export const acquire = (session: Client, pin: Pin) =>
  inTransaction(session, () => acquirePin(session, pin, lifetimeMs));

export async function acquired(session: Client, pin: Pin) {
  const result = await acquire(session, pin);
  if (result.status !== "pinned") {
    throw new Error("The snapshot was not pinned");
  }
  return result.pinId;
}

/** Delete the selected snapshot. Answers `deleted`, or the code of Postgres for why not. */
export const collect = (session: Client) =>
  session.query("DELETE FROM quasit_snapshot WHERE id = 'selected'").then(
    ({ rowCount }) => (rowCount === 1 ? "deleted" : "nothing to delete"),
    (error: unknown) => (error as { code?: string }).code,
  );

export const count = async (db: Client, table: "quasit_selection_pin" | "quasit_snapshot") =>
  (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]?.n;

/** Start `work` on `waiting`, and answer once it waits for a lock of `holder`, or has ended without. */
export async function startedBehind<Result>(holder: Client, waiting: Client, work: () => Promise<Result>) {
  const { rows } = await waiting.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
  let isSettled = false;
  const result = work().finally(() => {
    isSettled = true;
  });
  const isBehind = "SELECT pg_backend_pid() = ANY (pg_blocking_pids($1)) AS behind";
  await vi.waitFor(async () => {
    const [row] = (await holder.query<{ behind: boolean }>(isBehind, [rows[0]?.pid])).rows;
    if (!isSettled && !row?.behind) {
      throw new Error("The other session has not reached the lock");
    }
  }, 15_000);
  return { result };
}
