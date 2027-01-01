import { expect, test } from "vitest";

import type { SavedRun } from "@quasit/api/internal";

import { startText, tookText } from "../../src/runs/words.js";

const noon = new Date(2027, 0, 1, 12).getTime();
const queued: SavedRun = { runId: "r", status: "queued", rawStatus: "ENQUEUED", createdAt: noon - 90_000 };
const begun = { ...queued, dequeuedAt: noon - 60_000 };

test("a run took from when it got its turn until it ended, and one that got none has only its place in the queue", () => {
  const rows: readonly (readonly [SavedRun, string, string])[] = [
    [queued, "Queued today 11:58:30", "—"],
    [{ ...queued, status: "cancelled", completedAt: noon }, "Queued today 11:58:30", "—"],
    [{ ...begun, status: "running" }, "Today 11:59:00", "1 min 0 s so far"],
    [{ ...begun, status: "succeeded", completedAt: noon - 58_000 }, "Today 11:59:00", "2.0 s"],
    // That it ended was told, and not when.
    [{ ...begun, status: "interrupted" }, "Today 11:59:00", "—"],
  ];
  expect(rows.map(([run]) => [startText(run, noon), tookText(run, noon)])).toEqual(
    rows.map(([, started, took]) => [started, took]),
  );
});
