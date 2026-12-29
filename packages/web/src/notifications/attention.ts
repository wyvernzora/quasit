import type { ListRunsParams } from "@quasit/api";

import type { RunSummary } from "../api/client.js";

/** How many failed runs one read asks for, newest first. */
export const attentionLimit = 100;

/** The read of the failed runs that need attention: the newest failed runs that are not tests. */
export const failedRuns: ListRunsParams = { status: "failed", test: "false", limit: attentionLimit };

/** The start of the day `now` falls in: the browser's local midnight. */
export const dayStart = (now: number) => new Date(now).setHours(0, 0, 0, 0);

/** When a failed run failed: when it recorded its outcome, or its start for one that recorded none. */
const failedAt = (run: RunSummary) => run.endedAt ?? run.startedAt;

/**
 * The failed runs that need attention, the latest failure first: those that failed on or after `since`, the day's
 * start, and after `seen`, when the last failed run marked as seen failed, if one was. A run counts by when it failed,
 * not when it started, so one that started before midnight or before the mark and failed after it still needs
 * attention.
 */
export const unseenRuns = (runs: readonly RunSummary[], since: number, seen: number | undefined) =>
  runs
    .filter(run => failedAt(run) >= since && (seen === undefined || failedAt(run) > seen))
    .sort((a, b) => failedAt(b) - failedAt(a));

/**
 * Whether the read may have left out failed runs that need attention: it answered as many as it asked for, and all of
 * them need it. When one did not, the runs that started before it are taken to be of an earlier day or seen.
 * ponytail: the server lists runs by their start, so a run that started before the 100 read and failed after them is
 * left out unsaid; a filter by end time on `GET /runs` would close that.
 */
export const capped = (read: readonly RunSummary[], unseen: readonly RunSummary[]) =>
  read.length === attentionLimit && unseen.length === attentionLimit;

/** The sentence under the rows when the read was capped, with the words that link to the failed runs. */
export const cappedWords = {
  before: "Showing the newest " + String(attentionLimit) + " ",
  link: "failed runs",
  after: " of today.",
} as const;

/** The sidebar's badge: how many things need attention, or none when nothing does. */
export const badgeText = (count: number) => (count === 0 ? undefined : String(count));

/** The seen time that marking `unseen` as seen keeps: when the last of them failed. */
export const seenTime = (unseen: readonly RunSummary[]) => Math.max(...unseen.map(failedAt));

/** What marking failed runs as seen says. */
export const seenToast = (count: number) =>
  "Marked " + String(count) + (count === 1 ? " failed run" : " failed runs") + " as seen. They stay on the Runs page.";
