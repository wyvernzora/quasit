import { expect, it, vi } from "vitest";

import type { SaveCoverage } from "../../../../src/saved/check/queue.js";
import {
  headsAndCheck,
  isRequested,
  pendingCheck,
  removeCheck,
  requestCheck,
} from "../../../../src/store/saved/draft/check.js";
import { readHeads } from "../../../../src/store/saved/draft/heads.js";
import { id } from "../../../support/saved/saving.js";
import { withPostgres } from "../../../support/store/database.js";

import { draftTables, storeSnapshot } from "./fixture.js";

const some = (changed: string[], callers: string[]): SaveCoverage => ({
  changed: changed.map(id),
  callers: callers.map(id),
});
const asked = (snapshotId: string, contextId: string, draft: bigint, coverage: SaveCoverage) => ({
  snapshotId,
  contextId,
  scope: { kind: "save", draft, coverage } as const,
});

withPostgres("the check that a draft waits for", url => {
  it("is of the newest draft alone, and covers what the ones before it did", async () => {
    const { session, observer } = await draftTables(url());
    for (const snapshot of ["d1", "d2", "d3", "d4"]) {
      await storeSnapshot(session, snapshot, {});
    }
    expect(await pendingCheck(observer)).toBeUndefined();
    await requestCheck(session, asked("d1", "x1", 1n, some(["b"], ["c"])));
    const second = asked("d2", "x1", 2n, some(["a", "b"], ["c", "d"]));
    expect(await requestCheck(session, asked("d2", "x1", 2n, some(["a"], ["d"])))).toEqual(second);
    expect(await pendingCheck(observer)).toEqual(second);
    // Nothing holds the first draft any more.
    await session.query("DELETE FROM quasit_snapshot WHERE id = 'd1'");
    const third = asked("d3", "x2", 3n, "all");
    expect(await requestCheck(session, asked("d3", "x2", 3n, some(["a"], [])))).toEqual(third);
    expect(await requestCheck(session, asked("d4", "x2", 4n, some([], [])))).toEqual({
      ...third,
      snapshotId: "d4",
      scope: { ...third.scope, draft: 4n },
    });
    expect(await pendingCheck(observer)).toMatchObject({ snapshotId: "d4", scope: { coverage: "all" } });
  });

  it("is read with the heads in one statement, also where nothing waits", async () => {
    const { session, observer } = await draftTables(url());
    await storeSnapshot(session, "d1", {});
    const heads = await readHeads(session);
    expect(await headsAndCheck(observer)).toStrictEqual({ heads, check: undefined });
    const check = asked("d1", "x1", 1n, some(["a"], ["b"]));
    await requestCheck(session, check);
    const statements = vi.spyOn(observer, "query");
    expect(await headsAndCheck(observer)).toStrictEqual({ heads, check });
    expect(statements).toHaveBeenCalledOnce();
  });

  it("is made by one of the same draft in the same context that covers as much, and by no other", async () => {
    const { session, observer } = await draftTables(url());
    await storeSnapshot(session, "d1", {});
    await storeSnapshot(session, "d2", {});
    const pending = asked("d1", "x1", 2n, some(["a"], ["b"]));
    expect(await isRequested(session, pending)).toBe(false);
    await requestCheck(session, pending);
    for (const enough of [some(["a"], ["b"]), some(["a", "b", "c"], []), "all"] as const) {
      expect(await isRequested(session, asked("d1", "x1", 2n, enough))).toBe(true);
    }
    for (const other of [
      asked("d2", "x1", 2n, "all"),
      asked("d1", "x2", 2n, "all"),
      asked("d1", "x1", 1n, "all"),
      asked("d1", "x1", 2n, some(["a"], [])),
    ]) {
      expect(await isRequested(session, other)).toBe(false);
    }
    await requestCheck(session, asked("d1", "x1", 2n, "all"));
    expect(await isRequested(session, pending)).toBe(false);
    await removeCheck(session);
    expect(await pendingCheck(observer)).toBeUndefined();
  });
});
