import { expect, onTestFinished, test, vi } from "vitest";

import type { SavedRun } from "@quasit/api/internal";

import { toldRun } from "../support/told-runs.js";

const midnight = new Date(2026, 11, 27).getTime();
const run = (runId: string, endedAfter: number) =>
  toldRun({ runId, status: "failed", createdAt: midnight + 5, completedAt: midnight + endedAfter }).run;
const shown = run("shown", 50);

/** A page that a browser opens at noon which has kept `text`, and what another page of it does. */
async function opened(text: string) {
  const kept = new Map<string, string>();
  const listeners = new Map<string, () => void>();
  vi.useFakeTimers({ now: midnight + 43_200_000 });
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: kept.set.bind(kept) });
  vi.stubGlobal("addEventListener", listeners.set.bind(listeners));
  vi.stubGlobal("removeEventListener", listeners.delete.bind(listeners));
  onTestFinished(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  vi.resetModules();
  const key = "quasit.notifications.seen";
  kept.set(key, text);
  const rules = await import("../../src/notifications/attention.js");
  const page = await import("../../src/notifications/seen.js");
  onTestFinished(page.seen.subscribe(() => undefined));
  const markElsewhere = (seen: object) => kept.set(key, JSON.stringify(seen));
  return { ...rules, ...page, markElsewhere, tell: () => listeners.get("storage")?.() };
}

const unended = run("unended", 0);
delete unended.completedAt;

test.each<[string, SavedRun[], SavedRun[]]>([
  ["failed before the last one that was", [run("between", 40)], [run("between", 40)]],
  ["has no recorded end and was queued before that", [unended], [unended]],
  ["was not read at all", [], []],
])("marking what was shown hides no run that %s", async (_, others, left) => {
  const { markSeen, seen, unseenRuns, canMissRuns } = await opened(String(midnight + 60));
  const ended = { runs: [shown, ...others], since: midnight, lookedBackTo: midnight + 4 };
  expect(unseenRuns(ended, seen.snapshot())).toHaveLength(ended.runs.length);
  markSeen([shown]);
  expect(unseenRuns(ended, seen.snapshot())).toEqual(left);
  expect(canMissRuns(ended)).toBe(true);
});

test("what another page of the browser marked counts at once, is kept, and goes a day after its day is over", async () => {
  const { markSeen, seen, markElsewhere, tell } = await opened("{}");
  markElsewhere({ old: midnight - 86_400_001, yesterday: midnight - 1, theirs: midnight + 1 });
  tell();
  expect(seen.snapshot()).toHaveProperty("theirs");
  markElsewhere({ old: midnight - 86_400_001, yesterday: midnight - 1, theirs: midnight + 1, later: midnight + 2 });
  markSeen([shown]);
  expect(seen.snapshot()).toEqual({
    yesterday: midnight - 1,
    theirs: midnight + 1,
    later: midnight + 2,
    shown: midnight + 50,
  });
});
