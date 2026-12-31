import { expect, it } from "vitest";

import type { SaveCoverage } from "../../../../src/saved/check/queue.js";
import { pendingCheck, requestCheck } from "../../../../src/store/saved/draft/check.js";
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
});
