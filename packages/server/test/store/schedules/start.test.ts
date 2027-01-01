import { expect, it, vi } from "vitest";

import { scheduledRunId } from "../../../src/store/schedules/slot.js";
import { decideFirstEntry, scheduleSkips } from "../../../src/store/schedules/start.js";
import { decisions } from "../../support/durable/decisions.js";
import { withPostgres } from "../../support/store/database.js";
import { minute, noon, scheduledWorkspace, second, slotAt } from "../../support/store/schedules.js";

vi.setConfig({ testTimeout: 60_000 });

const runId = scheduledRunId(slotAt());
withPostgres("the first entry of a scheduled run", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  async function admitted() {
    const world = await scheduledWorkspace(url(), opening);
    await world.decide();
    const enter = (firstClaimAt: number, { decide } = world.stores) =>
      decide(({ db }) => decideFirstEntry(db, { runId, firstClaimAt }));
    return { ...world, enter };
  }

  it.each([
    ["more than 30 seconds after its slot", noon + 30 * second + 1, "late"],
    ["30 seconds before its slot", noon - 30 * second, "early"],
  ])("is skipped for a claim %s, and leaves the workflow occupied", async (_, claim, reason) => {
    const { enter, pool, occupied } = await admitted();
    expect(await enter(claim)).toEqual({ disposition: "skip", reason });
    expect([...(await scheduleSkips(pool).readMany([runId, "another"]))]).toEqual([[runId, reason]]);
    expect(await occupied()).toEqual([{ id: runId, phase: "queued", isOpen: true }]);
    const claimed = "SELECT first_claim_at::float8 AS at FROM quasit_schedule_start";
    expect((await pool.query(claimed)).rows).toEqual([{ at: claim }]);
  });

  it("is decided once by two claims at once, and by the one that came first", async () => {
    const { asRival, blocked, pool } = await admitted();
    const late = () => asRival(session => decideFirstEntry(session, { runId, firstClaimAt: noon + minute }));
    const { entry, other } = await asRival(async session => {
      const entry = await decideFirstEntry(session, { runId, firstClaimAt: noon + second });
      const other = late();
      await blocked();
      return { entry, other };
    });
    expect([entry, await other]).toEqual([{ disposition: "run" }, { disposition: "run" }]);
    expect(await scheduleSkips(pool).readMany([runId])).toEqual(new Map());
  });

  it("stays as it was over two restarts, though another claim is given", async () => {
    const { enter, loseCommit, takeOver, rows } = await admitted();
    await loseCommit(true, () => enter(noon + minute));
    const before = await rows();
    for (let restarts = 0; restarts < 2; restarts++) {
      const { stores } = await takeOver();
      expect(await enter(noon + second, stores)).toEqual({ disposition: "skip", reason: "late" });
      await stores.close();
    }
    expect(await rows()).toEqual(before);
  });

  it("is not decided for a run without a slot, or by a claim that is no whole number", async () => {
    const { enter, pool } = await admitted();
    await expect(enter(noon + 0.5)).rejects.toMatchObject({ code: "invalid" });
    await pool.query("DELETE FROM quasit_schedule_start");
    await expect(enter(noon)).rejects.toMatchObject({ code: "internal" });
  });
});
