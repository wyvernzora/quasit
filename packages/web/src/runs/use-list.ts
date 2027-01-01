import { useEffect, useMemo, useState } from "react";

import { anyRun, listQuery, queryKey, type RunFilters } from "./query.js";
import { type Listed, RunReader } from "./reader.js";

/** Interval of the list's refresh while it is shown, as the runs list has always refreshed. */
export const listRefreshMs = 3000;

/**
 * The runs the filters let through, newest first: what a first look finds, as soon as it finds it, and read again `ms`
 * after each read while `active`, or once with `ms` 0. `more` looks at older runs, while `next` says that there can be
 * some. Other filters begin a list of their own, and end the reads for the one before.
 */
export function useRunList(filters: RunFilters, active: boolean, ms = listRefreshMs) {
  const key = queryKey(listQuery(filters));
  const [listed, setListed] = useState<Listed & { readonly key: string }>({ key });
  const reader = useMemo(
    () =>
      new RunReader(listQuery(filters), now => {
        setListed({ key, ...now });
      }),
    [key],
  );
  const isFollowed = active || ms === 0;
  useEffect(() => (isFollowed ? reader.follow(ms) : undefined), [reader, isFollowed, ms]);
  const { found, error, isLooking }: Listed = listed.key === key ? listed : {};
  const more = () => {
    reader.readBack();
  };
  return { runs: found?.runs, error, next: found?.next, isLooking, more };
}

export type RunList = ReturnType<typeof useRunList>;

/**
 * The task's run count for its tab: the runs of the list when it holds them all and the tab's filters narrow it to the
 * task alone, and none when older runs follow, since counting those would read every one.
 */
export function taskRunCount(list: Pick<RunList, "runs" | "next">, filters: RunFilters, task: string) {
  const alone = queryKey(listQuery(filters)) === queryKey(listQuery({ ...anyRun, task }));
  return alone && list.runs && list.next === undefined ? list.runs.length : undefined;
}
