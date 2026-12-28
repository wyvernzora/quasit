import { useState } from "react";

import { get, type RunSummary } from "../api/client.js";
import { usePoll } from "../reads/hooks.js";

import { anyRun, listPath, moreRows, pageSize, type RunFilters } from "./query.js";

/** Interval of the list's refresh while it is shown, as the runs list has always refreshed. */
export const listRefreshMs = 3000;

/** What `GET /runs` answers: the newest runs, and a cursor when older ones follow. */
interface RunPage {
  readonly runs: readonly RunSummary[];
  readonly next?: string;
}

/** The newest answer, else the last one while it is for the same filters. */
function useShownPage(newest: RunPage | undefined, base: string) {
  const [last, setLast] = useState<{ readonly base: string; readonly page: RunPage }>();
  if (newest && last?.page !== newest) {
    setLast({ base, page: newest });
  }
  return newest ?? (last?.base === base ? last.page : undefined);
}

/**
 * The runs the filters let through, newest first: the newest 50, read again every `ms` while `active`, or once with
 * `ms` 0. `more` shows 50 more, each read being one request for every row shown, so the list is always one answer of
 * the server. Changing the filters shows 50 again. While a larger answer is read, the last answer for the same filters
 * stays in view; an answer for other filters or another number of rows is dropped.
 */
export function useRunList(filters: RunFilters, active: boolean, ms = listRefreshMs) {
  const base = listPath(filters);
  const [rows, setRows] = useState({ base, limit: pageSize });
  if (rows.base !== base) {
    setRows({ base, limit: pageSize });
  }
  const limit = rows.base === base ? rows.limit : pageSize;
  const path = listPath(filters, limit);
  const newest = usePoll(() => get<RunPage>(path), ms, active, path);
  const page = useShownPage(newest.data, base);
  const more = () => {
    setRows({ base, limit: moreRows(limit) });
  };
  return { runs: page?.runs, error: newest.error, next: page?.next, more };
}

export type RunList = ReturnType<typeof useRunList>;

/**
 * The task's run count for its tab: the runs of the list when it holds them all and the tab's filters narrow it to the
 * task alone, and none when older runs follow, since counting those would read every one.
 */
export function taskRunCount(list: Pick<RunList, "runs" | "next">, filters: RunFilters, task: string) {
  const alone = listPath(filters) === listPath({ ...anyRun, task });
  return alone && list.runs && list.next === undefined ? list.runs.length : undefined;
}
