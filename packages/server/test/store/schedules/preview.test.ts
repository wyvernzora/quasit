import { expect, it, vi } from "vitest";

import { previewSlots } from "../../../src/store/schedules/preview.js";
import { lastDecisions, readBounds } from "../../../src/store/schedules/records.js";
import { decisions } from "../../support/durable/decisions.js";
import { withPostgres } from "../../support/store/database.js";
import { minute, noon, scheduledWorkspace, scheduleNamed, slotAt } from "../../support/store/schedules.js";

vi.setConfig({ testTimeout: 60_000 });

const schedule = scheduleNamed("* * * * *");

withPostgres("the preview of a schedule", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("names what holds the next slots back once the clock went back", async () => {
    const { stores, decide, change, setClock } = await scheduledWorkspace(url(), opening);
    const preview = (automationId: string, count: number) =>
      stores.decide(async ({ db }) => {
        const bounds = await readBounds(db, automationId);
        return { bounds, slots: previewSlots(schedule, bounds, count) };
      });
    await decide();
    const now = noon - 3.5 * minute;
    await setClock(now);
    const effectiveAt = noon - 2 * minute;
    const discardedThrough = noon + minute;
    await change(`effective_at = ${String(effectiveAt)}, discarded_through = ${String(discardedThrough)}`);
    expect(await preview("automation-1", 6)).toEqual({
      bounds: { now, effectiveAt, lastDecidedAt: noon, discardedThrough },
      slots: [
        { at: noon - 3 * minute, suppressedBy: "not_in_effect" },
        { at: noon - 2 * minute, suppressedBy: "passed" },
        { at: noon - minute, suppressedBy: "passed" },
        { at: noon, suppressedBy: "passed" },
        { at: noon + minute, suppressedBy: "discarded" },
        { at: noon + 2 * minute },
      ],
    });
    // A schedule that was never live.
    expect((await preview("another", 1)).slots).toEqual([{ at: noon - 3 * minute }]);
  });

  it("is beside the last decision, whichever timer made it", async () => {
    const { pool, decide, change, setClock } = await scheduledWorkspace(url(), opening);
    const ofBoth = () => lastDecisions(pool, ["automation-1", "another"]);
    expect(await ofBoth()).toEqual(new Map());
    await decide();
    await change("timer_generation = 2");
    await setClock(noon + minute);
    const last = slotAt(noon + minute, 2n);
    const decidedAt = noon + minute;
    await decide(last);
    expect(await ofBoth()).toEqual(new Map([["automation-1", { ...last, disposition: "busy", decidedAt }]]));
  });
});
