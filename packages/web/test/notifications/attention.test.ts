import { expect, onTestFinished, test, vi } from "vitest";

import type { SavedRun } from "@quasit/api/internal";

import { savedApi } from "../support/saved-api.js";
import { toldRun } from "../support/told-runs.js";

const midnight = new Date(2026, 11, 27).getTime();
const run = (runId: string, createdAt: number, given: Partial<SavedRun> = {}) =>
  toldRun({ runId, status: "failed", createdAt, completedAt: createdAt + 10, ...given }).run;

/** The rules of a page whose server answers the two lists with these pages, one after the other. */
async function readFrom(lists: Readonly<Record<"failed" | "interrupted", readonly (readonly SavedRun[])[]>>) {
  const paths: string[] = [];
  const pagesOf = (status: "failed" | "interrupted") =>
    lists[status].map((runs, page) => {
      const before = lists[status].slice(0, page).flat().length;
      const path = `/v2/runs?status=${status}&test=false&limit=${String(100 - before)}`;
      const isLast = status === "interrupted" && page + 1 === lists[status].length;
      const answer = () => {
        paths.push(status);
        return Response.json({ runs, ...(!isLast && { next: `n${String(page + 1)}` }) });
      };
      return [page === 0 ? path : path + `&after=n${String(page)}`, answer] as const;
    });
  savedApi(Object.fromEntries([...pagesOf("failed"), ...pagesOf("interrupted")]));
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const rules = await import("../../src/notifications/attention.js");
  return { ...rules, paths, ended: await rules.readEndedRuns(midnight) };
}

test("the failed and the interrupted runs that ended today and were not seen need attention, the latest first", async () => {
  const lost = run("lost", midnight + 300, { status: "interrupted" });
  const overnight = run("overnight", midnight - 50, { completedAt: midnight + 400 });
  const unended = run("unended", midnight + 200);
  delete unended.completedAt;
  const failed = [unended, run("seen", midnight + 20), overnight, run("yesterday", midnight - 60)];
  const { ended, unseenRuns } = await readFrom({ failed: [failed], interrupted: [[lost]] });
  expect(unseenRuns(ended, { seen: midnight + 30 })).toEqual([overnight, lost, unended]);
});

test("a short page is read on to the start of the day, and older runs are missed if that is not reached", async () => {
  const today = run("today", midnight + 50);
  const yesterday = run("yesterday", midnight - 50);
  const reached = await readFrom({ failed: [[today], [], [yesterday]], interrupted: [[]] });
  expect(reached.ended.runs).toEqual([today, yesterday]);
  expect(reached.canMissRuns(reached.ended)).toBe(false);

  const { ended, canMissRuns, paths } = await readFrom({ failed: [[], [today], [], [yesterday]], interrupted: [[]] });
  expect(paths).toEqual(["failed", "failed", "failed", "interrupted"]);
  expect(canMissRuns(ended)).toBe(true);
});
