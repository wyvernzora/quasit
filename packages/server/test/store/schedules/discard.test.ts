import { expect, it, vi } from "vitest";

import { discardSlots } from "../../../src/store/schedules/discard.js";
import { lockGenerations } from "../../../src/store/saved/operations/generations.js";
import { decisions } from "../../support/durable/decisions.js";
import { withPostgres } from "../../support/store/database.js";
import { minute, noon, scheduledWorkspace, second, slotAt } from "../../support/store/schedules.js";

vi.setConfig({ testTimeout: 60_000 });

withPostgres("the discard of slots", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  async function discarding() {
    const world = await scheduledWorkspace(url(), opening);
    const discard = (through: number) => world.stores.decide(({ db }) => discardSlots(db, "automation-1", through));
    return { ...world, discard };
  }

  it("only ever goes up, and never to a slot that could still be decided", async () => {
    const { discard, setClock } = await discarding();
    expect(await discard(noon - 2 * minute)).toBe(noon - 2 * minute);
    expect(await discard(noon - 3 * minute)).toBe(noon - 2 * minute);
    await setClock(noon + 30 * second);
    expect(await discard(noon + minute)).toBe(noon - 1);
    await expect(discard(NaN)).rejects.toMatchObject({ code: "invalid" });
  });

  it("holds for every later timer once the decision is deleted, also after the automation was removed", async () => {
    const { discard, decide, setClock, stores, pool } = await discarding();
    await decide();
    await setClock(noon + minute);
    await discard(noon);
    await pool.query("DELETE FROM quasit_schedule_decision; DELETE FROM quasit_schedule_start");
    const move = { automationId: "automation-1", isNew: false, action: true, timer: true };
    const activate = (retired: boolean) =>
      stores.decide(async ({ db }) => {
        const moves = { automations: [{ ...move, retired }], authorities: [], secrets: [] };
        await (await lockGenerations(db, moves)).advance(noon - minute);
      });
    await activate(false);
    await setClock(noon);
    expect(await decide(slotAt(noon, 6n))).toEqual({ state: "refused", reason: "discarded" });
    await activate(true);
    const guard = "SELECT retired, discarded_through::float8 AS floor FROM quasit_workflow_guard";
    expect((await pool.query(guard)).rows).toEqual([{ retired: true, floor: noon }]);
  });
});
