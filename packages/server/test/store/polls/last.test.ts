import { expect, it, vi } from "vitest";

import { lastPolls } from "../../../src/store/polls/last.js";
import { decisions } from "../../support/durable/decisions.js";
import { withPostgres } from "../../support/store/database.js";
import { polledWorkspace, timed } from "../../support/store/polls.js";

vi.setConfig({ testTimeout: 60_000 });

const hourMs = 3_600_000;
/** What a later poll of the automation is, and whether the time of its timer counts from it. */
const later: [string, string, boolean][] = [
  ["interrupted", "disposition = 'interrupted'", true],
  ["cancelled", "disposition = 'cancelled'", false],
  ["of an earlier timer", "timer_generation = 4", false],
  ["reserved by a clock that was ahead", "reserved_at = reserved_at + 3600000", false],
];

withPostgres("the last poll of a timer", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it.each(later)("is judged right where a later one is %s", async (_, change, counts) => {
    const { end, pool, reserved } = await polledWorkspace(url(), opening);
    await reserved();
    await end("poll-1");
    await pool.query("UPDATE quasit_poll_attempt SET reserved_at = reserved_at - $1::float8", [hourMs]);
    await reserved(timed({ decisionId: "poll-2" }));
    await end("poll-2");
    await pool.query(`UPDATE quasit_poll_attempt SET ${change} WHERE decision_id = 'poll-2'`);
    const last = await lastPolls(pool, [
      { automationId: "automation-1", generation: 5n },
      { automationId: "automation-2", generation: 5n },
    ]);
    expect([...last.keys()]).toEqual(["automation-1"]);
    expect(Math.floor((last.get("automation-1") ?? NaN) / hourMs)).toBe(counts ? 0 : 1);
  });
});
