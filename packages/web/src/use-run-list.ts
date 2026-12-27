import { useState } from "react";

import { describe, get, type RunSummary } from "./api.js";
import { usePoll } from "./hooks.js";
import { anyRun, listPath, type RunFilters } from "./run-query.js";

/** One page of `GET /runs`. */
interface RunPage {
  readonly runs: readonly RunSummary[];
  readonly next?: string;
}

/** The older pages loaded below the newest, for the list they were loaded for, and the cursor after the last. */
interface Older {
  readonly path: string;
  readonly pages: number;
  readonly runs: readonly RunSummary[];
  readonly next?: string;
  readonly error?: string;
}

/** Interval of the list's refresh while it is shown, as the runs list has always refreshed. */
export const listRefreshMs = 3000;

/**
 * The runs the filters let through, newest first: the newest page, read again every `ms` while `active`, or once with
 * `ms` 0, and the older pages loaded one by one by `more` while the server gives a cursor. A run that moved onto an
 * older page between reads is listed once. Changing the filters starts again from the newest page.
 */
export function useRunList(filters: RunFilters, active: boolean, ms = listRefreshMs) {
  const path = listPath(filters);
  const newest = usePoll(() => get<RunPage>(path), ms, active, path);
  const [loaded, setLoaded] = useState<Older>({ path, pages: 0, runs: [] });
  const older = loaded.path === path ? loaded : { path, pages: 0, runs: [] };
  const next = older.pages ? older.next : newest.data?.next;
  const more = () => {
    if (next === undefined) return;
    get<RunPage>(listPath(filters, next)).then(
      page => {
        setLoaded(now => grown(now, path, page));
      },
      (error: unknown) => {
        setLoaded(now => ({ ...(now.path === path ? now : { path, pages: 0, runs: [] }), error: describe(error) }));
      },
    );
  };
  const seen = new Set<string>();
  const runs = [...(newest.data?.runs ?? []), ...older.runs].filter(run => !seen.has(run.runId) && seen.add(run.runId));
  return { runs: newest.data ? runs : undefined, error: newest.error ?? older.error, next, more };
}

/** The older pages with one more page added. */
function grown(now: Older, path: string, page: RunPage): Older {
  const kept = now.path === path ? now : { path, pages: 0, runs: [] };
  return { path, pages: kept.pages + 1, runs: [...kept.runs, ...page.runs], ...(page.next && { next: page.next }) };
}

export type RunList = ReturnType<typeof useRunList>;

/**
 * The task's run count for its tab: the runs of the list when it holds them all and the tab's filters narrow it to the
 * task alone, and none when older runs follow, since counting those would read every page.
 */
export function taskRunCount(list: Pick<RunList, "runs" | "next">, filters: RunFilters, task: string) {
  const alone = listPath(filters) === listPath({ ...anyRun, task });
  return alone && list.runs && list.next === undefined ? list.runs.length : undefined;
}
